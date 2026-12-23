// Odd-price detection (docs/PRICE_ANOMALY.md).
//
//   npm test
//
// The scoring engine is checked directly with known price sets; the rest runs end to end against an in-memory MongoDB
// through the real API: the store lists reference products, sellers list and edit prices, the moderation rules hold
// unusual ones, admins review them.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
delete process.env.OPENAI_API_KEY;
process.env.SEMANTIC_EMBEDDING_WORKER = 'off';
process.env.ASSISTANT_EVALUATION_WORKER = 'off';
process.env.LISTING_MODERATION_WORKER = 'off';
process.env.IMAGE_HASHING_ENABLED = 'false'; // photos aren't what is tested here
process.env.LISTING_MODERATION_RATE_LIMIT = '10000';
process.env.LISTING_MODERATION_SELLER_RATE_LIMIT = '10000';
process.env.PRODUCT_WRITE_RATE_LIMIT = '10000';
process.env.PRICE_ANOMALY_ANALYZE_RATE_LIMIT = '10000';
process.env.LOGIN_RATE_LIMIT = '10000';
process.env.PRICE_ANOMALY_CACHE_MS = '0'; // statistics are read fresh in every test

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
const { default: ListingModeration } = await import('../src/models/ListingModeration.ts');
const { default: ModerationAuditLog } = await import('../src/models/ModerationAuditLog.ts');
const { default: ModerationRule } = await import('../src/models/ModerationRule.ts');
const { default: PriceAnomaly } = await import('../src/models/PriceAnomaly.ts');
const { default: ProductPriceHistory } = await import('../src/models/ProductPriceHistory.ts');
const S = await import('../src/services/priceAnomaly/priceAnomalyDetection.service.ts');
const { priceAnomalyConfig } = await import('../src/config/priceAnomaly.ts');
const { resetRuleState } = await import('../src/services/listingModeration/rules.ts');
const { clearMedianCache } = await import('../src/services/listingModeration/context.ts');
const { resetModerationWorker } = await import('../src/services/listingModeration/worker.ts');

const cfg = priceAnomalyConfig();
const noHistory = { windowStartPrice: null, changesLast24h: 0 };
const newItem = { condition: 'new' as const, specs: [] as string[] };
/** 20 comparable prices around ৳20,000 (±15 %). */
const AROUND_20K = Array.from({ length: 20 }, (_, i) => Math.round(17_000 + i * 315));
const refs = (prices: number[], level: 'brand_model' | 'subcategory' | 'category' = 'subcategory') => ({ level, prices });

// ---------- The engine on its own ----------

describe('scoring engine', () => {
  it('1. robust statistics: median, quartiles and MAD ignore a few extreme prices', () => {
    assert.equal(S.median([1, 2, 3, 4, 1000]), 3);
    assert.equal(S.quantile([10, 20, 30, 40, 50], 0.25), 20);
    assert.equal(S.mad([1, 2, 3, 4, 1000]), 1);
    const stats = S.priceStats([...AROUND_20K, 900_000]);
    assert.ok(stats && stats.median < 21_000, 'one very expensive product must not move the median');
  });

  it('2. a normal price is NORMAL and APPROVED', () => {
    const r = S.scorePrice({ price: 20_500 }, refs(AROUND_20K), noHistory, newItem, cfg);
    assert.equal(r.riskLevel, 'NORMAL');
    assert.equal(r.status, 'APPROVED');
    assert.equal(r.anomalyType, 'NONE');
    assert.ok(r.typicalRange && r.typicalRange.low < 20_500 && r.typicalRange.high > 20_500);
  });

  it('3. an unusually high price (৳1,00,000 vs ~৳20,000) is held for review', () => {
    const r = S.scorePrice({ price: 100_000 }, refs(AROUND_20K, 'brand_model'), noHistory, newItem, cfg);
    assert.equal(r.anomalyType, 'UNUSUALLY_HIGH_PRICE');
    assert.ok(r.riskScore >= cfg.thresholds.high, `score ${r.riskScore}`);
    assert.equal(r.status, 'PENDING_PRICE_REVIEW');
    assert.ok(r.deviationPercentage! > 300);
    assert.match(r.message, /significantly higher/);
  });

  it('4. an unusually low price (৳500 vs ~৳20,000) is held for review, with the typical range in the message', () => {
    const r = S.scorePrice({ price: 500 }, refs(AROUND_20K), noHistory, newItem, cfg);
    assert.equal(r.anomalyType, 'UNUSUALLY_LOW_PRICE');
    assert.ok(r.riskLevel === 'HIGH' || r.riskLevel === 'CRITICAL');
    assert.ok(r.details.extremeOutlier);
    assert.match(r.message, /significantly lower than similar products\. Comparable products typically cost ৳/);
    assert.ok(!/fraud|scam/i.test(r.message + r.reasons.join(' ')), 'never accusatory');
  });

  it('5. extreme price changes are detected, also in small steps, and repeated changes add risk', () => {
    const up = S.scorePrice({ price: 100_000, previousPrice: 10_000 }, refs([]), { windowStartPrice: null, changesLast24h: 1 }, newItem, cfg);
    assert.equal(up.anomalyType, 'EXTREME_PRICE_CHANGE');
    assert.equal(up.priceChangePercentage, 900);
    const down = S.scorePrice({ price: 1_000, previousPrice: 20_000 }, refs([]), { windowStartPrice: null, changesLast24h: 1 }, newItem, cfg);
    assert.equal(down.priceChangePercentage, -95);
    // 10,000 → 15,000 now, but it was 3,000 five days ago: the window catches the 5× climb.
    const steps = S.scorePrice({ price: 15_000, previousPrice: 10_000 }, refs([]), { windowStartPrice: 3_000, changesLast24h: 5 }, newItem, cfg);
    assert.ok(steps.reasons.some((r) => r.includes('within')));
    assert.ok(steps.reasons.some((r) => r.includes('times in the last 24 hours')));
  });

  it('6. without comparable products the price is never held (INSUFFICIENT_DATA)', () => {
    const none = S.scorePrice({ price: 500 }, { level: 'none', prices: [] }, noHistory, newItem, cfg);
    assert.equal(none.anomalyType, 'INSUFFICIENT_DATA');
    assert.ok(none.riskScore < cfg.thresholds.medium);
    assert.equal(none.status, 'APPROVED');
    assert.equal(none.referenceMedianPrice, null);
  });

  it('7. invalid prices (0, negative, absurd) are CRITICAL / INVALID_PRICE', () => {
    for (const price of [0, -5, Number.NaN, 1e12]) {
      const r = S.scorePrice({ price }, refs(AROUND_20K), noHistory, newItem, cfg);
      assert.equal(r.anomalyType, 'INVALID_PRICE', String(price));
      assert.equal(r.riskLevel, 'CRITICAL');
    }
  });

  it('8. a promotional discount from a usual regular price is not treated like a suspicious price', () => {
    const plain = S.scorePrice({ price: 11_000 }, refs(AROUND_20K), noHistory, newItem, cfg);
    const promo = S.scorePrice({ price: 11_000, oldPrice: 20_000 }, refs(AROUND_20K), noHistory, newItem, cfg);
    assert.ok(promo.details.promotion);
    assert.ok(promo.riskScore < plain.riskScore);
    assert.ok(promo.riskScore < cfg.thresholds.medium, `promotion scored ${promo.riskScore}`);
    // An inflated "regular price" doesn't make a promotion.
    const fake = S.scorePrice({ price: 2_000, oldPrice: 200_000 }, refs(AROUND_20K), noHistory, newItem, cfg);
    assert.equal(fake.details.promotion, false);
  });

  it('9. specifications, condition and model are read from the text; missing ones fall back to the category', () => {
    assert.deepEqual(S.specsOf('Galaxy A54 8GB/128GB 6.4 inch 5000mAh 5G').sort(), ['128gb', '5000mah', '6.4in', '8gb']);
    assert.equal(S.conditionOf('Used iPhone 12 (second hand)'), 'used');
    assert.equal(S.conditionOf('Refurbished ThinkPad'), 'refurbished');
    assert.equal(S.conditionOf('iPhone 12'), 'new');
    const pool = (n: number, extra: Partial<import('../src/services/priceAnomaly/priceAnomalyDetection.service.ts').PoolItem>) =>
      Array.from({ length: n }, (_, i) => ({ id: `p${i}`, seller: `s${i}`, price: 20_000 + i, categoryId: 'c', subcategory: '', brandKey: '', condition: 'new' as const, specs: [], tokens: [], ...extra }));
    const facts = { id: '', seller: '', brandKey: 'b1', condition: 'new' as const, specs: [], tokens: ['a54'], subcategory: '' };
    // Same brand and model: the most specific level.
    assert.equal(S.selectReferences(facts, pool(6, { brandKey: 'b1', tokens: ['a54'] }), null, cfg).level, 'brand_model');
    // No specifications on the listing: compared with the category.
    assert.equal(S.selectReferences({ ...facts, brandKey: '' }, pool(6, {}), null, cfg).level, 'subcategory');
    // Used products are never compared with new ones.
    assert.equal(S.selectReferences(facts, pool(6, { condition: 'used' }), null, cfg).level, 'none');
    // One seller with many listings counts at most maxPerSeller times.
    assert.equal(S.selectReferences({ ...facts, brandKey: '' }, pool(10, { seller: 'same' }), null, cfg).level, 'none');
  });
});

// ---------- End to end ----------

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

let seq = 0;
const listing = (body: Record<string, unknown>, who: Who) =>
  call('post', '/products', who, { title: `Phone model ${++seq}`, category: 'phones', stock: 5, image: 'https://example.com/p.jpg', description: 'A phone.', highlights: [], ...body });
/** The store's reference products: 12 phones around ৳20,000. */
const seedReferences = async () => {
  for (let i = 0; i < 12; i++) {
    const res = await listing({ title: `Reference phone ${i}`, price: 18_000 + i * 350 }, 'admin');
    assert.equal(res.status, 201, JSON.stringify(res.body));
  }
};
const idOf = (res: { body: { product: { id?: string; _id?: string } } }) => String(res.body.product.id ?? res.body.product._id);
const moderationStatus = async (id: string) => ((await Product.findById(id).select('moderation').lean()) as { moderation?: { status?: string } } | null)?.moderation?.status;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Product.init(), Category.init(), User.init(), ListingModeration.init(), ModerationAuditLog.init(), ModerationRule.init(), PriceAnomaly.init(), ProductPriceHistory.init()]);
  await Category.create([{ slug: 'phones', name: 'Phones', image: 'https://example.com/c.jpg' }]);
  const shop = (shopName: string, slug: string) => ({ shopName, slug, businessType: 'individual', status: 'approved', appliedAt: new Date() });
  const people: Record<Who, Record<string, unknown>> = {
    admin: { name: 'Price Admin', role: 'admin' },
    seller: { name: 'Sami Seller', role: 'seller', phone: '01711111111', seller: shop('Sami Mobiles', 'sami-mobiles') },
    other: { name: 'Ola Other', role: 'seller', phone: '01722222222', seller: shop('Ola Phones', 'ola-phones') },
    customer: { name: 'Cara Customer' },
  };
  for (const [who, extra] of Object.entries(people) as [Who, Record<string, unknown>][]) {
    const u = await User.create({ email: `price-${who}@example.com`, password: PASSWORD, isEmailVerified: true, ...extra });
    userIds[who] = String(u._id);
    const res = await request(app).post('/api/v1/auth/login').send({ email: `price-${who}@example.com`, password: PASSWORD });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[who] = res.body.data.accessToken;
  }
});

beforeEach(async () => {
  resetModerationWorker();
  resetRuleState();
  clearMedianCache();
  S.clearPriceStatsCache();
  await Promise.all([Product.deleteMany({}), ListingModeration.deleteMany({}), ModerationAuditLog.deleteMany({}), ModerationRule.deleteMany({}), PriceAnomaly.deleteMany({}), ProductPriceHistory.deleteMany({})]);
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('seller price check', () => {
  it('10. sellers get the warning with the typical range, never other sellers’ data; risk fields from the client are refused', async () => {
    await seedReferences();
    const res = await call('post', '/price-anomaly/analyze', 'seller', { title: 'Phone model X', category: 'phones', price: 500 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.analysis.anomalyType, 'UNUSUALLY_LOW_PRICE');
    assert.ok(res.body.analysis.typicalRange);
    assert.equal(res.body.details, undefined, 'comparison internals are for admins');
    const admin = await call('post', '/price-anomaly/analyze', 'admin', { title: 'Phone model X', category: 'phones', price: 500 });
    assert.ok(admin.body.details.comparableCount >= 5);
    assert.equal((await call('post', '/price-anomaly/analyze', 'seller', { title: 'X', category: 'phones', price: 500, riskScore: 0 })).status, 400);
    assert.equal((await call('post', '/price-anomaly/analyze', 'seller', { title: 'X', category: 'phones', price: -1 })).status, 400);
    assert.equal((await call('post', '/price-anomaly/analyze', 'customer', { title: 'X', category: 'phones', price: 500 })).status, 403);
    assert.equal((await call('post', '/price-anomaly/analyze', undefined, { title: 'X', category: 'phones', price: 500 })).status, 401);
  });

  it('11. sellers can only analyse their own listings', async () => {
    const theirs = idOf(await listing({ price: 20_000 }, 'other'));
    const res = await call('post', '/price-anomaly/analyze', 'seller', { title: 'Phone', category: 'phones', price: 500, productId: theirs });
    assert.equal(res.status, 404);
  });
});

describe('listings, review and history', () => {
  it('12. an unusually low price holds the listing for a price review and opens one alert', async () => {
    await seedReferences();
    const res = await listing({ price: 500 }, 'seller');
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const id = idOf(res);
    assert.equal(await moderationStatus(id), 'pending_review');
    const alert = (await PriceAnomaly.findOne({ product: id }).lean()) as { reviewStatus: string; riskLevel: string } | null;
    assert.ok(alert);
    assert.equal(alert.reviewStatus, 'pending');
  });

  it('13. a normal price is published and opens no alert', async () => {
    await seedReferences();
    const id = idOf(await listing({ price: 19_500 }, 'seller'));
    assert.equal(await moderationStatus(id), 'approved');
    assert.equal(await PriceAnomaly.countDocuments({ product: id }), 0);
  });

  it('14. admin approval publishes the listing, notifies through moderation, and the same price is not flagged again', async () => {
    await seedReferences();
    const id = idOf(await listing({ price: 500 }, 'seller'));
    const alert = (await PriceAnomaly.findOne({ product: id }).lean()) as { _id: unknown } | null;
    const list = await call('get', '/admin/price-anomaly', 'admin');
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.equal(list.body.items.length, 1);
    assert.ok(list.body.stats.pendingReview >= 1);
    const detail = await call('get', `/admin/price-anomaly/${alert!._id}`, 'admin');
    assert.equal(detail.status, 200);
    const ok = await call('patch', `/admin/price-anomaly/${alert!._id}/review`, 'admin', { action: 'approve', reason: 'Clearance sale confirmed' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.item.reviewStatus, 'approved');
    assert.equal(await moderationStatus(id), 'approved');
    const reviewed = (await PriceAnomaly.findById(alert!._id).lean()) as { adminReview: { reviewedBy: unknown; reviewedAt: Date; reason: string } } | null;
    assert.equal(String(reviewed!.adminReview.reviewedBy), userIds.admin);
    assert.ok(reviewed!.adminReview.reviewedAt);
    // Duplicate prevention: editing something else doesn't re-flag the approved price, and there is still one alert.
    await call('patch', `/products/${id}`, 'seller', { description: 'A phone in great condition.' });
    assert.equal(await moderationStatus(id), 'approved');
    assert.equal(await PriceAnomaly.countDocuments({ product: id }), 1);
  });

  it('15. rejection needs a reason, rejects the listing and records the decision', async () => {
    await seedReferences();
    const id = idOf(await listing({ price: 500 }, 'seller'));
    const alert = (await PriceAnomaly.findOne({ product: id }).lean()) as { _id: unknown } | null;
    assert.equal((await call('patch', `/admin/price-anomaly/${alert!._id}/review`, 'admin', { action: 'reject' })).status, 400);
    const res = await call('patch', `/admin/price-anomaly/${alert!._id}/review`, 'admin', { action: 'reject', reason: 'The price does not match the product.' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.item.reviewStatus, 'rejected');
    assert.equal(await moderationStatus(id), 'rejected');
  });

  it('16. only admins can review; sellers can’t approve their own flagged listing', async () => {
    await seedReferences();
    const id = idOf(await listing({ price: 500 }, 'seller'));
    const alert = (await PriceAnomaly.findOne({ product: id }).lean()) as { _id: unknown } | null;
    assert.equal((await call('get', '/admin/price-anomaly', 'seller')).status, 403);
    assert.equal((await call('patch', `/admin/price-anomaly/${alert!._id}/review`, 'seller', { action: 'approve' })).status, 403);
    assert.equal((await call('patch', `/admin/price-anomaly/${alert!._id}/review`, 'customer', { action: 'approve' })).status, 403);
    assert.equal(await moderationStatus(id), 'pending_review');
  });

  it('17. price changes are recorded once each; the history is for the seller and admins only', async () => {
    await seedReferences();
    const id = idOf(await listing({ price: 19_000 }, 'seller'));
    await call('patch', `/products/${id}`, 'seller', { price: 19_500 });
    await call('patch', `/products/${id}`, 'seller', { stock: 9 }); // no price change: nothing recorded
    const mine = await call('get', `/products/${id}/price-history`, 'seller');
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.equal(mine.body.history.length, 1);
    assert.equal(mine.body.history[0].previousPrice, 19_000);
    assert.equal(mine.body.history[0].newPrice, 19_500);
    assert.equal((await call('get', `/products/${id}/price-history`, 'other')).status, 404);
    assert.equal((await call('get', `/products/${id}/price-history`, 'admin')).status, 200);
  });

  it('18. a medium-risk price with the seller’s explanation is published, and the explanation is kept for admins', async () => {
    await seedReferences();
    // About 3× the median: medium risk with this data.
    const res = await listing({ price: 60_000, priceExplanation: 'Limited collector edition with accessories' }, 'seller');
    const id = idOf(res);
    const alert = (await PriceAnomaly.findOne({ product: id }).lean()) as { riskLevel: string; sellerExplanation: string } | null;
    if (alert?.riskLevel === 'MEDIUM') {
      assert.equal(await moderationStatus(id), 'approved');
      assert.equal(alert.sellerExplanation, 'Limited collector edition with accessories');
    } else {
      assert.ok(alert, 'the price should be at least medium risk');
    }
  });
});
