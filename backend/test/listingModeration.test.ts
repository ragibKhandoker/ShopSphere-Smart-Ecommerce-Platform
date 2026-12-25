// Listing moderation (docs/LISTING_MODERATION.md).
//
//   npm test
//
// The pure engine is checked directly (normalisation, links, context); the rest runs end to end against an in-memory
// MongoDB through the real API: sellers create and edit listings, the rules decide, admins review. The AI provider is
// always a stand-in (setModerationProvider); OpenAI is never called. The background worker is off and driven by hand
// with processModerationJobs().

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
delete process.env.OPENAI_API_KEY; // only the stand-in provider is ever used
process.env.SEMANTIC_EMBEDDING_WORKER = 'off';
process.env.ASSISTANT_EVALUATION_WORKER = 'off';
process.env.LISTING_MODERATION_WORKER = 'off'; // the tests drive the worker with processModerationJobs()
process.env.LISTING_MODERATION_RATE_LIMIT = '10000';
process.env.LISTING_MODERATION_SELLER_RATE_LIMIT = '10000';
process.env.PRODUCT_WRITE_RATE_LIMIT = '10000';
process.env.IMAGE_HASHING_ENABLED = 'false'; // copied photos have their own tests (copiedPhoto.test.ts)

mock.module(new URL('../src/services/semanticSearch/searchIndexes.ts', import.meta.url).href, {
  namedExports: {
    vectorIndexDefinition: () => ({}),
    textIndexDefinition: () => ({}),
    searchIndexStates: async () => ({ vector: 'missing', text: 'missing', problem: null }),
    forgetIndexStates: () => {},
    ensureSearchIndexes: async () => ({ vector: 'unchanged', text: 'unchanged' }),
  },
});

const { default: app } = await import('../src/app.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Category } = await import('../src/models/Category.js');
const { default: User } = await import('../src/models/User.js');
const { default: Notification } = await import('../src/models/Notification.ts');
const { default: ListingModeration } = await import('../src/models/ListingModeration.ts');
const { default: ModerationAuditLog } = await import('../src/models/ModerationAuditLog.ts');
const { default: ModerationRule } = await import('../src/models/ModerationRule.ts');
const { DEFAULT_RULES } = await import('../src/services/listingModeration/defaultRules.ts');
const E = await import('../src/services/listingModeration/engine.ts');
const N = await import('../src/services/listingModeration/normalize.ts');
const { ProviderError, setModerationProvider } = await import('../src/services/listingModeration/provider.ts');
const { resetRuleState, patternProblem } = await import('../src/services/listingModeration/rules.ts');
const { clearMedianCache } = await import('../src/services/listingModeration/context.ts');
const { notifySeller } = await import('../src/services/listingModeration/listing-moderation.service.ts');
const { processModerationJobs, resetModerationWorker } = await import('../src/services/listingModeration/worker.ts');

type RuleConfig = import('../src/services/listingModeration/engine.ts').RuleConfig;
type ListingInput = import('../src/services/listingModeration/engine.ts').ListingInput;
type ModerationProvider = import('../src/services/listingModeration/provider.ts').ModerationProvider;
type Summary = import('@shopsphere/shared').SellerModerationSummary;

// ---------- Helpers for the pure engine ----------

const ruleOf = (ruleId: string, patch: Partial<RuleConfig> = {}): RuleConfig => {
  const def = DEFAULT_RULES.find((r) => r.ruleId === ruleId);
  assert.ok(def, `no default rule ${ruleId}`);
  return {
    keywords: [],
    patterns: [],
    exceptions: [],
    productTypes: [],
    contextCategories: [],
    fields: ['title', 'description', 'highlights', 'tags'],
    enabled: true,
    requirements: null,
    ...def,
    ...patch,
  } as RuleConfig;
};

const listing = (patch: Partial<ListingInput> = {}): ListingInput => ({
  title: 'Wireless earbuds',
  brand: '',
  category: 'phones',
  subcategory: '',
  sku: '',
  shortDescription: '',
  description: '',
  highlights: [],
  tags: [],
  price: 2500,
  oldPrice: null,
  images: [{ url: 'https://example.com/p.jpg', provider: 'external', publicId: '' }],
  ...patch,
});

// ---------- Stand-in AI provider ----------

const provider = {
  textScores: [] as { name: string; score: number }[],
  failText: null as InstanceType<typeof ProviderError> | null,
  failImages: null as InstanceType<typeof ProviderError> | null,
  textCalls: 0,
  imageCalls: 0,
};
const fakeProvider: ModerationProvider = {
  name: 'test',
  moderateText: async () => {
    provider.textCalls++;
    if (provider.failText) throw provider.failText;
    return provider.textScores;
  },
  moderateImages: async () => {
    provider.imageCalls++;
    if (provider.failImages) throw provider.failImages;
    return [];
  },
};

// ---------- Database & people ----------

let mongod: MongoMemoryServer;
const PASSWORD = 'Secret123';
type Who = 'admin' | 'seller' | 'other' | 'customer';
const tokens = {} as Record<Who, string>;
const userIds = {} as Record<Who, string>;
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
const call = (method: Method, url: string, who?: Who, body?: object) => {
  const req = request(app)[method](`/api/v1${url}`);
  if (who) req.set('Authorization', `Bearer ${tokens[who]}`);
  return body ? req.send(body) : req;
};

const PHOTO = 'https://example.com/photo.jpg';
let seq = 0;
/** A seller creates a listing; returns its id and the moderation summary the API answered with. */
const createListing = async (body: Record<string, unknown>, who: Who = 'seller') => {
  seq++;
  const res = await call('post', '/products', who, { category: 'phones', price: 2500 + seq, stock: 10, image: PHOTO, description: '', highlights: [], ...body });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const id = String(res.body.product.id ?? res.body.product._id);
  return { id, moderation: res.body.moderation as Summary | undefined, body: res.body };
};
const statusOf = async (id: string) => ((await Product.findById(id).select('moderation').lean()) as { moderation?: { status?: string; rev?: string } } | null)?.moderation;
const recordOf = (id: string) => ListingModeration.findOne({ product: id }).lean() as unknown as Promise<{ status: string; categories: string[]; hits: { ruleId: string; source: string }[]; providerState: string; falsePositive: boolean; decidedBy: string } | null>;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Product.init(), Category.init(), User.init(), Notification.init(), ListingModeration.init(), ModerationAuditLog.init(), ModerationRule.init()]);
  await Category.create([
    { slug: 'phones', name: 'Phones', image: 'https://example.com/c1.jpg' },
    { slug: 'books', name: 'Books', image: 'https://example.com/c2.jpg' },
    { slug: 'toys', name: 'Toys', image: 'https://example.com/c3.jpg' },
  ]);
  const shop = (shopName: string, slug: string) => ({ shopName, slug, businessType: 'individual', status: 'approved', appliedAt: new Date() });
  const people: Record<Who, Record<string, unknown>> = {
    admin: { name: 'Mod Admin', role: 'admin' },
    seller: { name: 'Sami Seller', role: 'seller', phone: '01711111111', seller: shop('Sami Gadgets', 'sami-gadgets') },
    other: { name: 'Ola Other', role: 'seller', phone: '01722222222', seller: shop('Ola Store', 'ola-store') },
    customer: { name: 'Cara Customer' },
  };
  for (const [who, extra] of Object.entries(people) as [Who, Record<string, unknown>][]) {
    const u = await User.create({ email: `mod-${who}@example.com`, password: PASSWORD, isEmailVerified: true, ...extra });
    userIds[who] = String(u._id);
    const res = await request(app).post('/api/v1/auth/login').send({ email: `mod-${who}@example.com`, password: PASSWORD });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[who] = res.body.data.accessToken;
  }
});

beforeEach(async () => {
  Object.assign(provider, { textScores: [], failText: null, failImages: null, textCalls: 0, imageCalls: 0 });
  setModerationProvider(null);
  resetModerationWorker();
  resetRuleState();
  clearMedianCache();
  for (const key of ['LISTING_MODERATION_ENABLED', 'LISTING_MODERATION_MANUAL_REVIEW_ENABLED', 'LISTING_MODERATION_IMAGE_CHECK_ENABLED', 'LISTING_MODERATION_MAX_RETRIES']) delete process.env[key];
  await Promise.all([Product.deleteMany({}), Notification.deleteMany({}), ListingModeration.deleteMany({}), ModerationAuditLog.deleteMany({}), ModerationRule.deleteMany({})]);
});

after(async () => {
  setModerationProvider(null);
  await mongoose.disconnect();
  await mongod.stop();
});

// ---------- The engine on its own ----------

describe('engine', () => {
  it('normalises spelling tricks, spacing and Bangla digits before matching', () => {
    assert.ok(E.keywordMatches('Pure C0CAINE here', 'cocaine'));
    assert.ok(E.keywordMatches('c o c a i n e for sale', 'cocaine'));
    assert.equal(N.plainText('০১৭১১'), '01711');
    assert.ok(!E.keywordMatches('Cocoa powder', 'cocaine'));
  });

  it('suspicious links: shorteners are held, trusted domains are not flagged', () => {
    const shortener = E.runRule(listing({ description: 'More photos at bit.ly/3xYz' }), ruleOf('SPAM-SHORTENER'), E.emptyContext());
    assert.ok(shortener);
    assert.equal(shortener.appliedAction, 'review');

    const links = ruleOf('SPAM-LINKS', { exceptions: ['example.com'] });
    assert.equal(E.runRule(listing({ description: 'Manual: https://support.example.com/manual.pdf' }), links, E.emptyContext()), null);
    assert.ok(E.runRule(listing({ description: 'Order at https://cheap-deals.test/buy' }), links, E.emptyContext()));
  });

  it('a banned word in a discussion category or only in the description goes to review, never rejection', () => {
    const drugs = ruleOf('BAN-DRUGS');
    const inTitle = E.runRule(listing({ title: 'Cocaine 5g pure' }), drugs, E.emptyContext());
    assert.equal(inTitle?.appliedAction, 'reject');
    const book = E.runRule(listing({ title: 'Cocaine Nights (paperback novel)', category: 'books' }), drugs, { ...E.emptyContext(), categoryPath: ['books'] });
    assert.equal(book?.appliedAction, 'review');
    const described = E.runRule(listing({ title: 'Crime thriller DVD box set', description: 'A detective hunts a heroin smuggling ring across the city.' }), drugs, E.emptyContext());
    assert.ok(described && described.appliedAction !== 'reject');
  });

  it('a toy gun is not a weapon', () => {
    assert.equal(E.runRule(listing({ title: 'Toy pistol water blaster for kids' }), ruleOf('BAN-WEAPONS'), E.emptyContext()), null);
  });

  it('sellers get the policy and a message, never the rule id or matched words', () => {
    const rules = [ruleOf('RESTR-MEDICINE')];
    const hits = E.runRules(listing({ title: 'Tramadol 50mg tablets' }), rules, E.emptyContext());
    const reasons = E.sellerReasons(hits, rules);
    assert.equal(reasons.length, 1);
    assert.ok(!JSON.stringify(reasons).includes('RESTR-MEDICINE'));
    assert.ok(!JSON.stringify(reasons).toLowerCase().includes('tramadol'));
    assert.ok(reasons[0].requirements?.documentation.length);
  });

  it('rejects unsafe custom patterns', () => {
    assert.ok(patternProblem('(a+)+$'));
    assert.ok(patternProblem('(\\w)\\1'));
    assert.ok(patternProblem('[unclosed'));
    assert.equal(patternProblem('\\bfake\\s+rolex\\b'), null);
  });
});

// ---------- Through the API ----------

describe('listing moderation', () => {
  it('1-2. spam and keyword stuffing are flagged and kept off the shop', async () => {
    const { id, moderation } = await createListing({ title: 'BEST BEST BEST CHEAP PHONE BUY NOW BEST OFFER' });
    assert.equal(moderation?.status, 'flagged');
    assert.equal(moderation?.message, 'Your product needs attention. Please review the moderation feedback.');
    const record = await recordOf(id);
    assert.ok(record?.categories.includes('spam'));
    assert.ok(record?.hits.some((h) => h.ruleId === 'SPAM-STUFFING'));
    assert.equal((await call('get', `/products/${id}`)).status, 404);
  });

  it('3. a seller’s duplicate listing is flagged', async () => {
    const body = { title: 'Redmi Note 13 Pro 8/256GB Midnight Black', description: 'Brand new in a sealed box, with one year of official warranty and the original fast charger in the box.' };
    const first = await createListing(body);
    assert.equal(first.moderation?.status, 'approved');
    const second = await createListing(body);
    assert.notEqual(second.moderation?.status, 'approved');
    assert.ok((await recordOf(second.id))?.hits.some((h) => h.ruleId === 'DUP-SELLER'));
  });

  it('4. a link shortener sends the listing to review', async () => {
    const { moderation } = await createListing({ title: 'Phone case, clear silicone', description: 'See more colours at bit.ly/case-colours' });
    assert.equal(moderation?.status, 'pending_review');
    assert.equal(moderation?.message, 'Your product is waiting for administrator review.');
  });

  it('5. abuse: a threat goes to review', async () => {
    const { id, moderation } = await createListing({ title: 'USB charger 20W', description: 'Leave a bad review and you will die.' });
    assert.equal(moderation?.status, 'pending_review');
    assert.ok((await recordOf(id))?.categories.includes('abuse'));
  });

  it('6. Bangla: a banned item is rejected and a threat goes to review', async () => {
    const banned = await createListing({ title: 'গাঁজা বিক্রি হবে' });
    assert.equal(banned.moderation?.status, 'rejected');
    const threat = await createListing({ title: 'মোবাইল কভার', description: 'খারাপ রিভিউ দিলে তোকে মেরে ফেলব' });
    assert.equal(threat.moderation?.status, 'pending_review');
  });

  it('7 & 12. banned items are rejected automatically', async () => {
    const { id, moderation } = await createListing({ title: 'Pistol 9mm with ammunition' });
    assert.equal(moderation?.status, 'rejected');
    assert.equal(moderation?.message, 'Your product listing was rejected.');
    assert.equal((await call('get', `/products/${id}`)).status, 404);
    const notes = await Notification.find({ user: userIds.seller, type: 'listing_rejected' }).lean();
    assert.equal(notes.length, 1);
  });

  it('8. restricted items wait for review with their requirements; sellers see no rule internals', async () => {
    const { id, moderation } = await createListing({ title: 'Tramadol 50mg tablets, 10 strips' });
    assert.equal(moderation?.status, 'pending_review');
    const res = await call('get', `/seller/moderation/listings/${id}`, 'seller');
    assert.equal(res.status, 200);
    const reason = res.body.listing.moderation.reasons.find((r: { category: string }) => r.category === 'restricted');
    assert.ok(reason?.requirements?.documentation.length);
    assert.ok(!JSON.stringify(res.body).includes('RESTR-MEDICINE'));
    assert.ok(!JSON.stringify(res.body).toLowerCase().includes('evidence'));
  });

  it('9. false positives: a book, a toy and a description-only mention are not rejected', async () => {
    const book = await createListing({ title: 'Cocaine Nights - paperback novel', category: 'books' });
    assert.notEqual(book.moderation?.status, 'rejected');
    const toy = await createListing({ title: 'Toy pistol water blaster for kids', category: 'toys' });
    assert.equal(toy.moderation?.status, 'approved');
    const dvd = await createListing({ title: 'Crime thriller DVD box set', description: 'A detective hunts a heroin smuggling ring across the city.' });
    assert.notEqual(dvd.moderation?.status, 'rejected');
  });

  it('10. an image provider failure never publishes a risky listing; a clean one is decided by the rules', async () => {
    process.env.LISTING_MODERATION_IMAGE_CHECK_ENABLED = 'true';
    process.env.LISTING_MODERATION_MAX_RETRIES = '0';
    setModerationProvider(fakeProvider);
    provider.failImages = new ProviderError('Image check failed', false);

    const clean = await createListing({ title: 'Silicone phone stand, adjustable' });
    assert.equal(clean.moderation?.status, 'checking');
    assert.equal((await call('get', `/products/${clean.id}`)).status, 404); // hidden while checking
    await processModerationJobs();
    assert.equal((await statusOf(clean.id))?.status, 'approved');
    assert.equal((await recordOf(clean.id))?.providerState, 'failed');
    assert.ok(await ModerationAuditLog.exists({ product: clean.id, action: 'provider_failed' }));

    const flagged = await createListing({ title: 'BEST BEST BEST CHEAP CASE BUY NOW' });
    await processModerationJobs();
    assert.notEqual((await statusOf(flagged.id))?.status, 'approved');
  });

  it('11. a clean listing is approved, published, and the seller isn’t notified for nothing', async () => {
    const { id, moderation } = await createListing({ title: 'Anker 20W USB-C charger', description: 'Fast charging for phones and tablets.' });
    assert.equal(moderation?.status, 'approved');
    assert.equal(moderation?.message, 'Your product listing has been approved.');
    assert.equal((await call('get', `/products/${id}`)).status, 200);
    assert.equal(await Notification.countDocuments({ user: userIds.seller }), 0);
  });

  it('13. manual review: request changes, resubmit, reject (reason required), approve', async () => {
    const { id } = await createListing({ title: 'Phone case, clear', description: 'Colours at bit.ly/more-colours' });
    assert.equal((await statusOf(id))?.status, 'pending_review');

    const queue = await call('get', '/admin/moderation/queue?status=pending_review', 'admin');
    assert.equal(queue.status, 200);
    assert.ok(queue.body.items.some((i: { productId: string }) => i.productId === id));

    const changes = await call('post', `/admin/moderation/listings/${id}/request-changes`, 'admin', { reason: 'Please remove the outside link.' });
    assert.equal(changes.status, 200, JSON.stringify(changes.body));
    assert.equal((await statusOf(id))?.status, 'changes_requested');
    assert.equal(await Notification.countDocuments({ user: userIds.seller, type: 'listing_changes_requested' }), 1);
    const seen = await call('get', `/seller/moderation/listings/${id}`, 'seller');
    assert.equal(seen.body.listing.moderation.feedback, 'Please remove the outside link.');

    // The seller fixes it: checked again, published, told.
    const edit = await call('put', `/products/${id}`, 'seller', { description: 'Available in five colours.' });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.equal(edit.body.moderation.status, 'approved');
    assert.equal(await Notification.countDocuments({ user: userIds.seller, type: 'listing_approved' }), 1);

    const noReason = await call('post', `/admin/moderation/listings/${id}/reject`, 'admin', {});
    assert.equal(noReason.status, 400);
    const reject = await call('post', `/admin/moderation/listings/${id}/reject`, 'admin', { reason: 'Counterfeit brand reported by the owner.' });
    assert.equal(reject.status, 200);
    assert.equal((await call('get', `/products/${id}`)).status, 404);

    const approve = await call('post', `/admin/moderation/listings/${id}/approve`, 'admin', {});
    assert.equal(approve.status, 200);
    assert.equal((await statusOf(id))?.status, 'approved');
    assert.equal((await recordOf(id))?.decidedBy, 'admin');
  });

  it('13b. approving a listing the system held marks a false positive', async () => {
    const { id } = await createListing({ title: 'Cocaine Nights - paperback novel', category: 'books' });
    assert.equal((await statusOf(id))?.status, 'pending_review');
    await call('post', `/admin/moderation/listings/${id}/approve`, 'admin', {});
    assert.equal((await recordOf(id))?.falsePositive, true);
    const stats = await call('get', '/admin/moderation/analytics?days=7', 'admin');
    assert.equal(stats.status, 200);
    assert.ok(stats.body.totals.falsePositives >= 1);
  });

  it('14. edits re-check moderated fields only; stock changes keep the decision', async () => {
    const { id } = await createListing({ title: 'Samsung 25W charger' });
    const before = await statusOf(id);
    assert.equal(before?.status, 'approved');

    const stock = await call('put', `/products/${id}`, 'seller', { stock: 3 });
    assert.equal(stock.status, 200);
    assert.equal((await statusOf(id))?.rev, before?.rev);

    const banned = await call('put', `/products/${id}`, 'seller', { title: 'Revolver with live rounds' });
    assert.equal(banned.status, 200);
    assert.equal((await statusOf(id))?.status, 'rejected');
    assert.equal((await call('get', `/products/${id}`)).status, 404);
  });

  it('14b. image answers are reused for unchanged photos', async () => {
    process.env.LISTING_MODERATION_IMAGE_CHECK_ENABLED = 'true';
    setModerationProvider(fakeProvider);
    const { id } = await createListing({ title: 'Leather phone wallet' });
    await processModerationJobs();
    assert.equal(provider.imageCalls, 1);
    await call('put', `/products/${id}`, 'seller', { description: 'Genuine leather, three card slots.' });
    await processModerationJobs();
    assert.equal(provider.imageCalls, 1); // same photo: not sent again
    assert.equal(provider.textCalls, 2); // the text changed
  });

  it('15. sellers see only their own listings and never the admin APIs; they can’t set a status', async () => {
    const { id } = await createListing({ title: 'Phone case, clear', description: 'Colours at bit.ly/more' });
    assert.equal((await call('get', `/seller/moderation/listings/${id}`, 'other')).status, 404);
    const mine = await call('get', '/seller/moderation/listings?status=all', 'other');
    assert.equal(mine.body.listings.length, 0);
    assert.equal((await call('get', '/admin/moderation/queue', 'seller')).status, 403);
    assert.equal((await call('post', `/admin/moderation/listings/${id}/approve`, 'seller', {})).status, 403);

    const sneaky = await call('post', '/products', 'seller', { title: 'Sneaky listing', category: 'phones', price: 100, stock: 1, image: PHOTO, moderation: { status: 'approved' } });
    assert.equal(sneaky.status, 400);
  });

  it('16. admin APIs need an admin', async () => {
    assert.equal((await call('get', '/admin/moderation/queue')).status, 401);
    assert.equal((await call('get', '/admin/moderation/rules', 'customer')).status, 403);
    assert.equal((await call('get', '/seller/moderation/listings', 'customer')).status, 403);
  });

  it('17. held listings are excluded from the shop and search; legacy products stay', async () => {
    const legacy = await Product.create({ title: 'Legacy phone holder', category: 'phones', price: 300, stock: 2, image: PHOTO, seller: userIds.seller });
    const held = await createListing({ title: 'Phone holder, bit.ly/holder', description: 'bit.ly/holder' });
    const approved = await createListing({ title: 'Car phone holder, magnetic' });

    const shop = await call('get', '/products?limit=50');
    const ids = shop.body.products.map((p: { id: string }) => p.id);
    assert.ok(ids.includes(String(legacy._id)));
    assert.ok(ids.includes(approved.id));
    assert.ok(!ids.includes(held.id));
    assert.equal((await call('get', `/products/${held.id}`)).status, 404);
    assert.equal((await call('get', `/products/${legacy._id}`)).status, 200);
    // The product JSON never carries the moderation state.
    assert.equal((await call('get', `/products/${approved.id}`)).body.product?.moderation, undefined);
  });

  it('18. every decision is in the audit log', async () => {
    const { id } = await createListing({ title: 'Tramadol 50mg tablets' });
    await call('post', `/admin/moderation/listings/${id}/reject`, 'admin', { reason: 'No pharmacy licence on file.' });
    const logs = await call('get', `/admin/moderation/audit-logs?productId=${id}`, 'admin');
    assert.equal(logs.status, 200);
    const actions = logs.body.logs.map((l: { action: string }) => l.action);
    assert.ok(actions.includes('auto_decision'));
    assert.ok(actions.includes('reject'));
    const rejected = logs.body.logs.find((l: { action: string }) => l.action === 'reject');
    assert.equal(rejected.actorRole, 'admin');
    assert.equal(rejected.newStatus, 'rejected');
  });

  it('19. notifications are not sent twice for the same event', async () => {
    const { id } = await createListing({ title: 'Pistol for sale' });
    assert.equal(await Notification.countDocuments({ user: userIds.seller, type: 'listing_rejected' }), 1);
    const product = { productId: id, sellerId: userIds.seller, title: 'Pistol for sale' };
    await notifySeller(product, 'rejected', null, 'same-key');
    await notifySeller(product, 'rejected', null, 'same-key');
    assert.equal(await Notification.countDocuments({ user: userIds.seller, type: 'listing_rejected' }), 2);
  });

  it('20. provider failures: retried while transient; afterwards low risk is published, never high risk', async () => {
    process.env.LISTING_MODERATION_MAX_RETRIES = '1';
    setModerationProvider(fakeProvider);
    provider.failText = new ProviderError('Timed out', true);

    const { id } = await createListing({ title: 'Braided USB-C cable 2m' });
    assert.equal((await statusOf(id))?.status, 'checking');
    await processModerationJobs();
    assert.equal((await statusOf(id))?.status, 'checking'); // will be tried again
    await ListingModeration.updateOne({ product: id }, { $set: { 'job.retryAt': new Date(0) } });
    await processModerationJobs();
    assert.equal((await statusOf(id))?.status, 'approved'); // out of tries, nothing risky found

    // A provider that answers: a high score holds the listing for review (the AI never rejects alone).
    provider.failText = null;
    provider.textScores = [{ name: 'harassment', score: 0.95 }];
    const ai = await createListing({ title: 'Plain phone case' });
    await processModerationJobs();
    assert.equal((await statusOf(ai.id))?.status, 'pending_review');
  });

  it('moderation can be turned off: listings publish as before', async () => {
    process.env.LISTING_MODERATION_ENABLED = 'false';
    const { id, moderation } = await createListing({ title: 'BEST BEST BEST CHEAP PHONE' });
    assert.equal(moderation, undefined);
    assert.equal((await call('get', `/products/${id}`)).status, 200);
  });
});

describe('rules API', () => {
  it('built-in rules can’t be deleted; protected ones need a reason to be weakened', async () => {
    const list = await call('get', '/admin/moderation/rules', 'admin');
    assert.equal(list.status, 200);
    const drugs = list.body.rules.find((r: { ruleId: string }) => r.ruleId === 'BAN-DRUGS');
    assert.ok(drugs?.protected);

    assert.equal((await call('delete', `/admin/moderation/rules/${drugs.id}`, 'admin')).status, 409);
    assert.equal((await call('patch', `/admin/moderation/rules/${drugs.id}`, 'admin', { enabled: false })).status, 409);
    const off = await call('patch', `/admin/moderation/rules/${drugs.id}`, 'admin', { enabled: false, changeReason: 'Testing the rule switch' });
    assert.equal(off.status, 200);
    assert.equal(off.body.rule.enabled, false);
  });

  it('custom keyword rules apply to new listings; unsafe patterns are refused; used rules are archived', async () => {
    const bad = await call('post', '/admin/moderation/rules', 'admin', { name: 'Bad pattern', category: 'spam', severity: 'medium', detectionType: 'pattern', patterns: ['(a+)+$'], threshold: 0.6, action: 'flag' });
    assert.equal(bad.status, 400);
    const notCritical = await call('post', '/admin/moderation/rules', 'admin', { name: 'Fake watches', category: 'banned', severity: 'high', detectionType: 'keywords', keywords: ['replica watch'], threshold: 0.6, action: 'reject' });
    assert.equal(notCritical.status, 400);

    const made = await call('post', '/admin/moderation/rules', 'admin', { name: 'Replica watches', category: 'banned', severity: 'high', detectionType: 'keywords', keywords: ['replica watch'], threshold: 0.6, action: 'review', sellerMessage: 'Replica goods are not allowed.' });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.match(made.body.rule.ruleId, /^CUSTOM-/);

    const { id } = await createListing({ title: 'Replica watch, gold' });
    assert.equal((await statusOf(id))?.status, 'pending_review');
    const seller = await call('get', `/seller/moderation/listings/${id}`, 'seller');
    assert.ok(seller.body.listing.moderation.reasons.some((r: { message: string }) => r.message === 'Replica goods are not allowed.'));

    const removed = await call('delete', `/admin/moderation/rules/${made.body.rule.id}`, 'admin');
    assert.equal(removed.status, 200);
    assert.equal(removed.body.archived, true);
  });

  it('the rule tester decides without saving anything', async () => {
    const res = await call('post', '/admin/moderation/rules/preview', 'admin', { title: 'Cocaine 5g pure' });
    assert.equal(res.status, 200);
    assert.equal(res.body.decision.status, 'rejected');
    assert.equal(await ListingModeration.countDocuments({}), 0);
  });
});
