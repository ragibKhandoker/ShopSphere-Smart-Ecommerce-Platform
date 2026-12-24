// Legal pages, policy versions and acceptance, business details, and the contact form (docs/LEGAL_PAGES.md).
//
//   npm test
//
// Runs against an in-memory MongoDB through the real API, with the mailer replaced by a stub that records the emails.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
for (const name of ['LOGIN_RATE_LIMIT', 'REGISTER_RATE_LIMIT', 'OTP_VERIFY_RATE_LIMIT', 'CONTACT_RATE_LIMIT', 'POLICY_ACCEPT_RATE_LIMIT', 'LEGAL_WRITE_RATE_LIMIT']) process.env[name] = '100000';
process.env.RETURN_WINDOW_DAYS = '7';

interface Mail {
  to: string;
  subject: string;
  text: string;
}
const outbox: Mail[] = [];
mock.module(new URL('../src/config/mailer.ts', import.meta.url).href, {
  namedExports: { sendMail: async (mail: Mail) => void outbox.push(mail), isMailConfigured: () => true, verifyMailer: async () => true },
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: LegalPage, SYSTEM_PAGES } = await import('../src/models/LegalPage.ts');
const { default: LegalPageVersion } = await import('../src/models/LegalPageVersion.ts');
const { default: PolicyAcceptance } = await import('../src/models/PolicyAcceptance.ts');
const { default: BusinessInfo } = await import('../src/models/BusinessInfo.ts');
const { default: ContactInquiry } = await import('../src/models/ContactInquiry.ts');
const { default: Notification } = await import('../src/models/Notification.ts');
const { default: PendingRegistration } = await import('../src/models/PendingRegistration.ts');
const { default: AuditLog } = await import('../src/models/AuditLog.ts');
const { addStarterLegalPages } = await import('../src/services/legal/starterPages.ts');
const { legalFacts, missingIn, unknownTokens } = await import('../src/services/legal/facts.ts');

type AdminLegalPage = import('@shopsphere/shared').AdminLegalPage;
type BusinessInfoJson = import('@shopsphere/shared').BusinessInfo;

const PASSWORD = 'Secret123';
type Who = 'admin' | 'customer' | 'seller';
const tokens = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
let mongod: MongoMemoryServer;

const as = (who: Who | null, req: request.Test) => (who ? req.set('Authorization', `Bearer ${tokens[who]}`) : req);
const get = (path: string, who: Who | null = null) => as(who, request(app).get(`/api/v1${path}`));
const post = (path: string, body: object = {}, who: Who | null = null) => as(who, request(app).post(`/api/v1${path}`)).send(body);

const bySlug = async (slug: string): Promise<AdminLegalPage> => {
  const doc = await LegalPage.findOne({ slug }).lean();
  assert.ok(doc, `${slug} exists`);
  return (await get(`/admin/legal-pages/${doc._id}`, 'admin').expect(200)).body.page;
};
const publish = async (slug: string, body: object = {}) => {
  const page = await bySlug(slug);
  return post(`/admin/legal-pages/${page.id}/publish`, { revision: page.revision, reviewed: true, ...body }, 'admin');
};
const edit = async (slug: string, changes: object) => {
  const page = await bySlug(slug);
  return as('admin', request(app).patch(`/api/v1/admin/legal-pages/${page.id}`)).send({ revision: page.revision, ...changes });
};
/** Something done after the reply was sent. */
const eventually = async (check: () => Promise<boolean>) => {
  for (let i = 0; i < 60; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail('it never happened');
};

const EMPTY_INFO: BusinessInfoJson = {
  contactEmail: '', contactPhone: '', contactAddress: '', supportHours: '', facebookUrl: '', instagramUrl: '', youtubeUrl: '', xUrl: '',
  businessIdentity: '', privacyEmail: '', governingLaw: '', returnShipping: '', nonReturnableItems: '', refundTiming: '', sellerPayoutTerms: '', prohibitedProducts: '',
};

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([User.init(), LegalPage.init(), LegalPageVersion.init(), PolicyAcceptance.init(), ContactInquiry.init(), Notification.init(), PendingRegistration.init()]);
  const people: Record<Who, Record<string, unknown>> = {
    admin: { name: 'Lena Admin', role: 'admin' },
    customer: { name: 'Cora Customer' },
    seller: { name: 'Sumi Seller', role: 'seller', phone: '01733333333', seller: { shopName: 'Sumi Shop', slug: 'sumi-shop', businessType: 'individual', status: 'approved', appliedAt: new Date() } },
  };
  for (const [who, extra] of Object.entries(people) as [Who, Record<string, unknown>][]) {
    const user = await User.create({ email: `legal-${who}@example.com`, password: PASSWORD, isEmailVerified: true, ...extra });
    ids[who] = String(user._id);
    const res = await post('/auth/login', { email: `legal-${who}@example.com`, password: PASSWORD }).expect(200);
    tokens[who] = res.body.data.accessToken;
  }
});

beforeEach(async () => {
  outbox.length = 0;
  await Promise.all([
    LegalPage.deleteMany({}),
    LegalPageVersion.collection.deleteMany({}),
    PolicyAcceptance.deleteMany({}),
    BusinessInfo.deleteMany({}),
    ContactInquiry.deleteMany({}),
    Notification.deleteMany({}),
    PendingRegistration.deleteMany({}),
  ]);
  await addStarterLegalPages();
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

describe('the six standard drafts', () => {
  it('are added once, as drafts, and never over an admin’s text', async () => {
    assert.equal(await LegalPage.countDocuments({ status: 'draft' }), SYSTEM_PAGES.length);
    await LegalPage.updateOne({ slug: 'about' }, { $set: { title: 'Ours' } });
    assert.equal(await addStarterLegalPages(), 0);
    assert.equal((await LegalPage.findOne({ slug: 'about' }).lean())?.title, 'Ours');
  });

  it('use only placeholders that exist, and name what the owner has to confirm', async () => {
    const facts = await legalFacts();
    for (const page of await LegalPage.find().lean()) assert.deepEqual(unknownTokens(`${page.title}${page.description}${page.content}${page.seoTitle}${page.seoDescription}`, facts), [], page.slug);
    const returns = await LegalPage.findOne({ slug: 'return-refund-policy' }).lean();
    assert.deepEqual(missingIn(returns!.content, facts).map((m) => m.token).sort(), ['non_returnable_items', 'refund_timing', 'return_shipping']);
  });

  it('state no number of their own for returns: all policies quote the shop’s setting', async () => {
    for (const slug of ['return-refund-policy', 'terms-and-conditions', 'seller-policy']) {
      const page = await LegalPage.findOne({ slug }).lean();
      assert.match(page!.content, /\{\{return_window_days\}\}/, slug);
      assert.doesNotMatch(page!.content, /\b\d+ days/, slug);
    }
  });
});

describe('public pages', () => {
  it('never show a draft', async () => {
    assert.deepEqual((await get('/legal-pages').expect(200)).body.pages, []);
    for (const slug of SYSTEM_PAGES) assert.equal((await get(`/legal-pages/${slug}`)).body.code, 'LEGAL_PAGE_NOT_FOUND', slug);
  });

  it('show the published text with its facts, not later edits, and nothing internal', async () => {
    await publish('return-refund-policy');
    await edit('return-refund-policy', { content: 'A secret draft that is not ready yet.' });
    const { page } = (await get('/legal-pages/return-refund-policy').expect(200)).body;
    assert.match(page.content, /within \*\*7 days\*\*/);
    assert.doesNotMatch(page.content, /\{\{|secret/);
    assert.equal(page.version, 1);
    assert.equal(page.path, '/return-refund-policy');
    for (const key of ['sourceContent', 'revision', 'publishedBy', 'updatedBy', 'missing']) assert.ok(!(key in page), key);
  });

  it('disappear when archived', async () => {
    await publish('about');
    const { id } = await bySlug('about');
    await post(`/admin/legal-pages/${id}/archive`, {}, 'admin').expect(200);
    await get('/legal-pages/about').expect(404);
    await post(`/admin/legal-pages/${id}/archive`, {}, 'admin').expect(404);
  });

  it('are in the sitemap once published, the always-open ones only among the fixed pages', async () => {
    await publish('terms-and-conditions');
    await publish('privacy-policy');
    const { entries } = (await get('/seo/sitemap/legal').expect(200)).body;
    assert.deepEqual(entries.map((e: { path: string }) => e.path), ['/terms-and-conditions']);
  });
});

describe('admin editing', () => {
  it('is for admins only', async () => {
    const { id } = await bySlug('about');
    for (const who of [null, 'customer', 'seller'] as const) {
      const status = who ? 403 : 401;
      await get('/admin/legal-pages', who).expect(status);
      await get(`/admin/legal-pages/${id}`, who).expect(status);
      await get(`/admin/legal-pages/${id}/versions`, who).expect(status);
      await post(`/admin/legal-pages/${id}/publish`, { revision: 1, reviewed: true }, who).expect(status);
      await get('/admin/business-info', who).expect(status);
      await get('/admin/contact-inquiries', who).expect(status);
    }
  });

  it('takes HTML out and refuses unknown placeholders', async () => {
    const res = await edit('about', { content: '## Hello there\n\n<script>alert(1)</script><img src=x onerror=alert(1)>Plain words stay.' }).then((r) => r);
    assert.equal(res.status, 200);
    assert.equal(res.body.page.content, '## Hello there\n\nPlain words stay.');
    const bad = await edit('about', { content: 'Our fee is {{made_up_fee}} per order.' });
    assert.equal(bad.status, 400);
    assert.match(bad.body.errors.content, /made_up_fee/);
  });

  it('refuses to save or publish over somebody else’s change', async () => {
    const before = await bySlug('about');
    await edit('about', { title: 'About our shop' });
    const stale = await as('admin', request(app).patch(`/api/v1/admin/legal-pages/${before.id}`)).send({ revision: before.revision, title: 'Mine' });
    assert.equal(stale.status, 409);
    assert.equal(stale.body.code, 'LEGAL_PAGE_CONFLICT');
    assert.equal((await post(`/admin/legal-pages/${before.id}/publish`, { revision: before.revision, reviewed: true }, 'admin')).status, 409);
  });

  it('publishes only what the admin says they have reviewed', async () => {
    const page = await bySlug('about');
    await post(`/admin/legal-pages/${page.id}/publish`, { revision: page.revision }, 'admin').expect(400);
    await post(`/admin/legal-pages/${page.id}/publish`, { revision: page.revision, reviewed: false }, 'admin').expect(400);
    await get('/legal-pages/about').expect(404);
  });

  it('adds other pages under /legal, and deletes only ones that were never public', async () => {
    const created = await post('/admin/legal-pages', { title: 'Warranty Rules', content: 'How the warranty of a product works.' }, 'admin');
    assert.equal(created.status, 201);
    assert.equal(created.body.page.path, '/legal/warranty-rules');
    assert.equal((await post('/admin/legal-pages', { title: 'Warranty rules', content: 'The same address again, please.' }, 'admin')).status, 409);
    const remove = (id: string) => as('admin', request(app).delete(`/api/v1/admin/legal-pages/${id}`));
    await remove((await bySlug('about')).id).expect(409);
    await publish('warranty-rules');
    await remove(created.body.page.id).expect(409);
  });

  it('records publishing in the audit log', async () => {
    await publish('seller-policy');
    const entry = await AuditLog.findOne({ action: 'legal_page.published' }).sort({ createdAt: -1 }).lean();
    assert.equal((entry?.metadata as { slug?: string }).slug, 'seller-policy');
  });
});

describe('versions', () => {
  it('keep every published text, with who and when, and can be put back into the draft', async () => {
    await publish('about', { changeNote: 'First' });
    await edit('about', { content: 'The second text of this page.' });
    assert.equal((await publish('about', { changeNote: 'Second' })).body.page.version, 2);
    const { id } = await bySlug('about');
    const { versions } = (await get(`/admin/legal-pages/${id}/versions`, 'admin').expect(200)).body;
    assert.deepEqual(versions.map((v: { version: number; changeNote: string }) => [v.version, v.changeNote]), [[2, 'Second'], [1, 'First']]);
    assert.equal(versions[0].publishedBy.id, ids.admin);
    const old = (await get(`/admin/legal-pages/${id}/versions/1`, 'admin').expect(200)).body.version;
    assert.match(old.content, /Our story/);

    await post(`/admin/legal-pages/${id}/versions/1/restore`, {}, 'admin').expect(200);
    // The draft only: the site still shows version 2.
    assert.match((await get('/legal-pages/about')).body.page.content, /second text/);
    assert.match((await bySlug('about')).content, /\{\{site_name\}\}/);
    assert.equal((await publish('about')).body.page.version, 3);
  });

  it('don’t grow when nothing changed, or from two clicks', async () => {
    const page = await bySlug('about');
    const click = () => post(`/admin/legal-pages/${page.id}/publish`, { revision: page.revision, reviewed: true }, 'admin').then((r) => r.status);
    assert.deepEqual((await Promise.all([click(), click()])).sort(), [200, 409]);
    assert.equal((await publish('about')).status, 409);
    assert.equal(await LegalPageVersion.countDocuments(), 1);
  });

  it('keep the text people saw when a fact changes, and tell the admins', async () => {
    await publish('return-refund-policy');
    process.env.RETURN_WINDOW_DAYS = '14';
    try {
      assert.match((await get('/legal-pages/return-refund-policy')).body.page.content, /7 days/);
      assert.equal((await bySlug('return-refund-policy')).factsChanged, true);
      await publish('return-refund-policy');
      assert.match((await get('/legal-pages/return-refund-policy')).body.page.content, /14 days/);
    } finally {
      process.env.RETURN_WINDOW_DAYS = '7';
    }
  });
});

describe('business details', () => {
  const save = (info: Partial<BusinessInfoJson>, who: Who = 'admin') => as(who, request(app).put('/api/v1/admin/business-info')).send({ ...EMPTY_INFO, ...info });

  it('are empty until an admin fills them in, and only contact details are public', async () => {
    assert.ok(Object.values((await get('/business-info').expect(200)).body.info).every((v) => v === ''));
    await save({ contactEmail: 'Help@Example.com', governingLaw: 'The law we chose.' }).expect(200);
    const { info } = (await get('/business-info')).body;
    assert.equal(info.contactEmail, 'Help@Example.com');
    assert.ok(!('governingLaw' in info));
    await save({}, 'customer').expect(403);
  });

  it('refuse links that aren’t on the network they are for', async () => {
    for (const facebookUrl of ['javascript:alert(1)', 'http://facebook.com/x', 'https://facebook.com.evil.test/x']) assert.equal((await save({ facebookUrl })).status, 400, facebookUrl);
    await save({ facebookUrl: 'https://www.facebook.com/shop' }).expect(200);
  });

  it('go into the policies at the next publication', async () => {
    assert.ok((await bySlug('terms-and-conditions')).missing.some((m) => m.token === 'governing_law'));
    await save({ governingLaw: 'The law we chose applies.' });
    assert.ok(!(await bySlug('terms-and-conditions')).missing.some((m) => m.token === 'governing_law'));
    await publish('terms-and-conditions');
    assert.match((await get('/legal-pages/terms-and-conditions')).body.page.content, /The law we chose applies\./);
  });
});

describe('policy acceptance', () => {
  const pending = async (who: Who) => (await get('/legal-pages/pending-acceptance', who).expect(200)).body.policies.map((p: { slug: string }) => p.slug).sort();
  const accept = (slug: string, version: number, who: Who | null = 'customer') => post(`/legal-pages/${slug}/accept`, { version }, who);

  it('is asked for published policies only, by role, and never assumed', async () => {
    assert.deepEqual(await pending('customer'), []);
    for (const slug of ['terms-and-conditions', 'privacy-policy', 'seller-policy', 'return-refund-policy']) await publish(slug);
    assert.deepEqual(await pending('customer'), ['privacy-policy', 'terms-and-conditions']);
    assert.deepEqual(await pending('seller'), ['privacy-policy', 'seller-policy', 'terms-and-conditions']);
    assert.deepEqual(await pending('admin'), []);
    assert.equal(await PolicyAcceptance.countDocuments(), 0);
  });

  it('is saved once with its version and time', async () => {
    await publish('terms-and-conditions');
    await accept('terms-and-conditions', 1, null).expect(401);
    const first = await accept('terms-and-conditions', 1).expect(200);
    const again = await accept('terms-and-conditions', 1).expect(200);
    assert.equal(again.body.acceptance.acceptedAt, first.body.acceptance.acceptedAt);
    const rows = await PolicyAcceptance.find().lean();
    assert.deepEqual(rows.map((r) => [String(r.userId), r.policySlug, r.policyVersion, r.acceptanceContext]), [[ids.customer, 'terms-and-conditions', 1, 'policy_update']]);
    assert.deepEqual(await pending('customer'), []);
  });

  it('is refused for another version, a page nobody agrees to, and a policy for others', async () => {
    for (const slug of ['terms-and-conditions', 'seller-policy', 'return-refund-policy']) await publish(slug);
    assert.equal((await accept('terms-and-conditions', 2)).body.code, 'POLICY_VERSION_OUTDATED');
    await accept('return-refund-policy', 1).expect(404);
    await accept('seller-policy', 1).expect(404);
    assert.equal(await PolicyAcceptance.countDocuments(), 0);
  });

  it('is asked again for an important change, not for a small one, and an old answer doesn’t count for it', async () => {
    await publish('terms-and-conditions');
    await accept('terms-and-conditions', 1);
    await edit('terms-and-conditions', { content: 'A corrected spelling, nothing more.' });
    await publish('terms-and-conditions');
    assert.deepEqual(await pending('customer'), []);
    await edit('terms-and-conditions', { content: 'New rules that people have to agree to.' });
    await publish('terms-and-conditions', { requiresAcceptance: true });
    assert.deepEqual(await pending('customer'), ['terms-and-conditions']);
    assert.equal((await accept('terms-and-conditions', 1)).status, 409);
    await accept('terms-and-conditions', 3).expect(200);
    assert.deepEqual(await pending('customer'), []);
  });
});

describe('signing up', () => {
  const form = (email: string, extra: object = {}) => ({ name: 'Nadia New', email, password: PASSWORD, confirmPassword: PASSWORD, accountType: 'buyer', ...extra });
  const codeFor = (email: string) => outbox.filter((m) => m.to === email).at(-1)?.text.match(/\b\d{6}\b/)?.[0];

  it('works as before, and records nothing, while no policy is published', async () => {
    await post('/auth/register', form('plain@example.com')).expect(202);
    assert.equal(await PolicyAcceptance.countDocuments(), 0);
  });

  it('needs the current versions once they are published', async () => {
    await publish('terms-and-conditions');
    await publish('seller-policy');
    const without = await post('/auth/register', form('without@example.com'));
    assert.equal(without.status, 400);
    assert.equal(without.body.code, 'POLICY_NOT_ACCEPTED');
    assert.ok(without.body.errors.terms);
    await post('/auth/register', form('old@example.com', { acceptedPolicies: [{ slug: 'terms-and-conditions', version: 9 }] })).expect(400);
    // A seller agrees to the seller policy too.
    const seller = { accountType: 'seller', phone: '01712345678', shopName: 'Nadia Shop' };
    await post('/auth/register', form('seller-new@example.com', { ...seller, acceptedPolicies: [{ slug: 'terms-and-conditions', version: 1 }] })).expect(400);
    await post('/auth/register', form('seller-new@example.com', { ...seller, acceptedPolicies: ['terms-and-conditions', 'seller-policy'].map((slug) => ({ slug, version: 1 })) })).expect(202);
  });

  it('records what was agreed to when the account exists, not before', async () => {
    await publish('terms-and-conditions');
    const email = 'agreed@example.com';
    const res = await post('/auth/register', form(email, { acceptedPolicies: [{ slug: 'terms-and-conditions', version: 1 }] })).expect(202);
    assert.equal(await PolicyAcceptance.countDocuments(), 0);
    await post('/auth/verify-otp', { email, ticket: res.body.verification.ticket, otp: codeFor(email) }).expect(201);
    const user = await User.findOne({ email }).lean();
    const [row] = await PolicyAcceptance.find().lean();
    assert.equal(String(row.userId), String(user!._id));
    assert.equal(row.acceptanceContext, 'registration');
    assert.equal(row.policyVersion, 1);
  });
});

describe('the contact form', () => {
  const FORM = { name: 'Rahim Uddin', email: 'rahim@example.com', subject: 'Where is my parcel?', category: 'order_support', message: 'My order has not arrived yet. Can you look into it?' };

  it('saves the message, gives a reference, tells the admins and confirms by email', async () => {
    const res = await post('/contact', FORM).expect(201);
    assert.match(res.body.message, /^Thank you for contacting .+\. Your message has been submitted successfully\.$/);
    assert.match(res.body.reference, /^CT-\d{6}-[2-9A-Z]{5}$/);
    const saved = await ContactInquiry.findOne({ reference: res.body.reference }).lean();
    assert.equal(saved?.status, 'new');
    assert.equal(saved?.user, null);
    await eventually(async () => Boolean(await Notification.exists({ user: ids.admin, type: 'contact_inquiry' })));
    await eventually(async () => outbox.some((m) => m.to === FORM.email));
    const mail = outbox.find((m) => m.to === FORM.email)!;
    assert.match(mail.text, new RegExp(res.body.reference));
    // Anyone can enter anyone's address: their words don't travel with it.
    assert.doesNotMatch(mail.text, /parcel|Rahim/);
    assert.equal(await Notification.countDocuments({ type: 'contact_inquiry', user: { $ne: ids.admin } }), 0);
  });

  it('links the account when it is sent signed in', async () => {
    const { reference } = (await post('/contact', FORM, 'customer').expect(201)).body;
    assert.equal(String((await ContactInquiry.findOne({ reference }).lean())?.user), ids.customer);
  });

  it('checks every field and takes HTML out', async () => {
    const bad = await post('/contact', { name: '', email: 'nope', subject: '', category: 'sales', message: 'short' });
    assert.equal(bad.status, 400);
    assert.deepEqual(Object.keys(bad.body.errors).sort(), ['category', 'email', 'message', 'name', 'subject']);
    const { reference } = (await post('/contact', { ...FORM, message: '<script>alert(1)</script>Please help me with <b>this</b> order.' }).expect(201)).body;
    assert.equal((await ContactInquiry.findOne({ reference }).lean())?.message, 'Please help me with this order.');
  });

  it('counts the same message sent twice as one', async () => {
    const replies = await Promise.all([post('/contact', FORM), post('/contact', FORM)]);
    const again = await post('/contact', { ...FORM, message: FORM.message.toUpperCase() });
    assert.equal(new Set([...replies, again].map((r) => r.body.reference)).size, 1);
    assert.equal(await ContactInquiry.countDocuments(), 1);
  });

  it('drops what bots send without telling them, and refuses messages full of links', async () => {
    const trap = await post('/contact', { ...FORM, website: 'https://spam.test' }).expect(201);
    assert.ok(trap.body.reference);
    await post('/contact', { ...FORM, message: 'Buy now https://a.test https://b.test https://c.test https://d.test' }).expect(400);
    assert.equal(await ContactInquiry.countDocuments(), 0);
  });
});

describe('contact inquiries for admins', () => {
  const add = async (category: string, subject: string) =>
    String((await ContactInquiry.findOne({ reference: (await post('/contact', { name: 'Rahim Uddin', email: 'rahim@example.com', subject, category, message: `A message about ${subject}.` })).body.reference }).lean())?._id);
  const setStatus = (id: string, status: string) => as('admin', request(app).patch(`/api/v1/admin/contact-inquiries/${id}`)).send({ status });

  it('are listed, filtered and searched', async () => {
    const id = await add('order_support', 'Late parcel');
    await add('seller_support', 'Opening a shop');
    await setStatus(id, 'closed');
    const subjects = async (query: string) => (await get(`/admin/contact-inquiries${query}`, 'admin').expect(200)).body.inquiries.map((i: { subject: string }) => i.subject);
    assert.deepEqual(await subjects(''), ['Opening a shop', 'Late parcel']);
    assert.deepEqual(await subjects('?status=open'), ['Opening a shop']);
    assert.deepEqual(await subjects('?category=order_support'), ['Late parcel']);
    assert.deepEqual(await subjects('?search=parcel'), ['Late parcel']);
    assert.equal((await get('/admin/contact-inquiries', 'admin')).body.counts.closed, 1);
  });

  it('keep their status history and the day they were resolved', async () => {
    const id = await add('general', 'A question');
    const resolved = (await setStatus(id, 'resolved').expect(200)).body.inquiry;
    assert.ok(resolved.resolvedAt);
    // Again: nothing new.
    assert.equal((await setStatus(id, 'resolved')).body.inquiry.history.length, 2);
    const reopened = (await setStatus(id, 'in_progress')).body.inquiry;
    assert.equal(reopened.resolvedAt, null);
    assert.deepEqual(reopened.history.map((h: { status: string }) => h.status), ['new', 'resolved', 'in_progress']);
    assert.equal(reopened.history[1].by.id, ids.admin);
    await setStatus(id, 'done').expect(400);
  });

  it('keep notes between admins: not in lists, and not in the customer’s own data', async () => {
    const { reference } = (await post('/contact', { name: 'Cora Customer', email: 'legal-customer@example.com', subject: 'My account', category: 'other', message: 'A question about my account.' }, 'customer')).body;
    const id = String((await ContactInquiry.findOne({ reference }).lean())?._id);
    const noted = await post(`/admin/contact-inquiries/${id}/notes`, { text: 'Internal remark' }, 'admin').expect(201);
    assert.equal(noted.body.inquiry.notes[0].author.id, ids.admin);
    assert.doesNotMatch((await get('/admin/contact-inquiries', 'admin')).text, /Internal remark/);
    const { collectAccountData } = await import('../src/services/accountData.ts');
    const data = await collectAccountData(ids.customer, 'json');
    assert.equal(data?.contactInquiries[0].reference, reference);
    assert.doesNotMatch(JSON.stringify(data), /Internal remark/);
    await post(`/admin/contact-inquiries/${id}/notes`, { text: 'x' }, 'customer').expect(403);
  });
});
