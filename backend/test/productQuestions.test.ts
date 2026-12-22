// Product Q&A (docs/PRODUCT_QA.md): customers ask about products, sellers (or the ShopSphere team for its own
// products) answer in public, shoppers vote answers helpful and report bad content, admins moderate.
// Notifications, ownership, validation, spam limits, privacy and closed accounts.
//
//   npm test
//
// In-memory MongoDB.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

const MANY = '100000';
Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: MANY,
  LOGIN_GUESS_DAILY_LIMIT: MANY,
  RATE_LIMIT_MAX_REQUESTS: MANY,
  QUESTION_RATE_LIMIT: MANY,
  QUESTION_VOTE_RATE_LIMIT: MANY,
  QUESTION_REPORT_RATE_LIMIT: MANY,
  ANSWER_RATE_LIMIT: MANY,
});
for (const name of ['CLIENT_URL', 'JWT_SECRET', 'RATE_LIMIT_STORE', 'QUESTION_PENDING_PER_PRODUCT']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: ProductQuestion } = await import('../src/models/ProductQuestion.ts');
const { default: QuestionReport } = await import('../src/models/QuestionReport.ts');
const { default: Notification } = await import('../src/models/Notification.ts');
const { default: AuditLog } = await import('../src/models/AuditLog.ts');
const { forgetQuestionsOf } = await import('../src/services/productQuestions.ts');

// ---------- Helpers ----------

const PASSWORD = 'Secret123';
const tokens = { gadget: '', fashion: '', pending: '', rahim: '', karim: '', sumi: '', spammer: '', nadia: '', admin: '' };
type Who = keyof typeof tokens;
const ids = {} as Record<Who, mongoose.Types.ObjectId>;
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

const call = (method: Method, url: string, who?: Who) => {
  const req = request(app)[method](`/api/v1${url}`).set('X-Requested-With', 'XMLHttpRequest');
  return who ? req.set('Authorization', `Bearer ${tokens[who]}`) : req;
};
const ok = async (method: Method, url: string, who?: Who, body?: object) => {
  const req = call(method, url, who);
  const res = await (body ? req.send(body) : req);
  assert.ok(res.status < 300, `${method} ${url}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
const refused = async (status: number, code: string, method: Method, url: string, who?: Who, body?: object) => {
  const req = call(method, url, who);
  const res = await (body ? req.send(body) : req);
  assert.deepEqual([res.status, res.body.code, res.body.success], [status, code, false], JSON.stringify(res.body));
  return res.body;
};

const sellerData = (shopName: string, slug: string, status: string) => ({ shopName, slug, businessType: 'individual', status, appliedAt: new Date() });
const people: Record<Who, Record<string, unknown>> = {
  gadget: { name: 'Gazi Seller', phone: '01711111111', role: 'seller', seller: sellerData('Gadget House', 'gadget-house', 'approved') },
  fashion: { name: 'Farah Seller', phone: '01722222222', role: 'seller', seller: sellerData('Fashion Point', 'fashion-point', 'approved') },
  pending: { name: 'Pia Seller', phone: '01733333333', role: 'seller', seller: sellerData('New Shop', 'new-shop', 'pending') },
  rahim: { name: 'Rahim Ahmed Khan' },
  karim: { name: 'Karim' },
  sumi: { name: 'Sumi Akter' },
  spammer: { name: 'Sam Spam' },
  nadia: { name: 'Nadia Islam' },
  admin: { name: 'Admin User', role: 'admin' },
};

const product = (title: string, seller: Who | null, extra: Record<string, unknown> = {}) =>
  Product.create({ title, brand: 'Generic', category: 'phones', price: 100, stock: 5, image: 'https://example.com/p.jpg', ...(seller && { seller: ids[seller] }), ...extra });

const ask = (productId: unknown, who: Who, question: string) => call('post', `/products/${productId}/questions`, who).send({ question });
const asked = async (productId: unknown, who: Who, question: string) => {
  const res = await ask(productId, who, question);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.question as { id: string; status: string; askedBy: string; mine: boolean };
};
const list = async (productId: unknown, query = '', who?: Who) => ok('get', `/products/${productId}/questions${query}`, who);

let mongod: MongoMemoryServer;
const MODELS = [User, Product, ProductQuestion, QuestionReport, Notification, AuditLog] as unknown as mongoose.Model<unknown>[];

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all(MODELS.map((m) => m.init()));
  for (const who of Object.keys(people) as Who[]) {
    const user = await User.create({ email: `${who}@example.com`, password: PASSWORD, isEmailVerified: true, ...people[who] });
    ids[who] = user._id as mongoose.Types.ObjectId;
    const res = await request(app).post('/api/v1/auth/login').send({ email: `${who}@example.com`, password: PASSWORD });
    tokens[who] = res.body.data.accessToken;
  }
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

let phone: { _id: mongoose.Types.ObjectId };
let shirt: { _id: mongoose.Types.ObjectId };
let own: { _id: mongoose.Types.ObjectId };
beforeEach(async () => {
  await Promise.all([Product, ProductQuestion, QuestionReport, Notification].map((m) => (m as unknown as mongoose.Model<unknown>).deleteMany({})));
  // Audit records can't be deleted through the model.
  await AuditLog.collection.deleteMany({});
  phone = await product('Galaxy Phone X', 'gadget');
  shirt = await product('Cotton Shirt', 'fashion');
  own = await product('ShopSphere Gift Card', null);
});

const waitFor = async <T>(read: () => Promise<T | null | undefined>, what: string): Promise<T> => {
  for (let i = 0; i < 100; i++) {
    const value = await read();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail(`Never happened: ${what}`);
};

// ---------- Asking ----------

describe('asking a question', () => {
  it('a customer asks; it shows as pending, the seller is notified once', async () => {
    const q = await asked(phone._id, 'rahim', 'Does it support 5G in Bangladesh?');
    assert.equal(q.status, 'pending');
    assert.equal(q.askedBy, 'Rahim K.');
    assert.equal(q.mine, true);
    const notes = await Notification.find({ user: ids.gadget }).lean();
    assert.equal(notes.length, 1);
    assert.equal(notes[0].type, 'new_question');
    assert.equal(notes[0].category, 'marketplace');
    assert.equal(notes[0].link, `/seller/questions?question=${q.id}`);
    assert.equal(await Notification.countDocuments({ user: ids.fashion }), 0);
  });

  it('guests, sellers and admins can’t ask', async () => {
    const body = { question: 'Is the battery replaceable?' };
    await refused(401, 'NO_TOKEN', 'post', `/products/${phone._id}/questions`, undefined, body);
    await refused(403, 'FORBIDDEN', 'post', `/products/${phone._id}/questions`, 'fashion', body);
    await refused(403, 'FORBIDDEN', 'post', `/products/${phone._id}/questions`, 'admin', body);
  });

  it('checks the length (10–1000 characters) and keeps it plain text', async () => {
    await refused(400, 'VALIDATION_ERROR', 'post', `/products/${phone._id}/questions`, 'rahim', { question: 'Short?' });
    await refused(400, 'VALIDATION_ERROR', 'post', `/products/${phone._id}/questions`, 'rahim', { question: 'a'.repeat(1001) });
    await refused(400, 'VALIDATION_ERROR', 'post', `/products/${phone._id}/questions`, 'rahim', { question: '<b></b>     ' });
    const q = await asked(phone._id, 'rahim', 'Is it <script>alert(1)</script>waterproof?');
    const saved = await ProductQuestion.findById(q.id).lean();
    assert.ok(saved && !/[<>]/.test(saved.question), saved?.question);
  });

  it('refuses operator objects and unknown fields (no NoSQL injection)', async () => {
    await refused(400, 'VALIDATION_ERROR', 'post', `/products/${phone._id}/questions`, 'rahim', { question: { $gt: '' } });
    await refused(400, 'VALIDATION_ERROR', 'post', `/products/${phone._id}/questions`, 'rahim', { question: 'Is it waterproof at all?', customer: String(ids.karim) });
    assert.equal(await ProductQuestion.countDocuments(), 0);
  });

  it('can’t ask about deleted, inactive or draft products', async () => {
    const off = await product('Old Phone', 'gadget', { isActive: false });
    const draft = await product('Next Phone', 'gadget', { status: 'draft' });
    for (const p of [off, draft]) await refused(404, 'PRODUCT_NOT_FOUND', 'post', `/products/${p._id}/questions`, 'rahim', { question: 'Will this come back soon?' });
    await refused(404, 'PRODUCT_NOT_FOUND', 'post', `/products/${new mongoose.Types.ObjectId()}/questions`, 'rahim', { question: 'Will this come back soon?' });
    await refused(404, 'PRODUCT_NOT_FOUND', 'post', '/products/not-an-id/questions', 'rahim', { question: 'Will this come back soon?' });
  });

  it('spam: the same question twice, too many waiting, links and repeated characters', async () => {
    await asked(phone._id, 'karim', 'What colours does it come in?');
    await refused(409, 'CONFLICT', 'post', `/products/${phone._id}/questions`, 'karim', { question: '  what   colours does it come in?' });
    for (let i = 2; i <= 5; i++) await asked(phone._id, 'karim', `Question number ${i} about the phone?`);
    await refused(409, 'CONFLICT', 'post', `/products/${phone._id}/questions`, 'karim', { question: 'Question number 6 about the phone?' });
    await asked(shirt._id, 'karim', 'Another product is fine to ask about?');
    await refused(400, 'VALIDATION_ERROR', 'post', `/products/${phone._id}/questions`, 'sumi', { question: 'Cheap http://a.co http://b.co http://c.co' });
    await refused(400, 'VALIDATION_ERROR', 'post', `/products/${phone._id}/questions`, 'sumi', { question: `Hello ${'!'.repeat(30)}` });
  });

  it('rate limits questions per account', async () => {
    process.env.QUESTION_RATE_LIMIT = '2';
    try {
      await asked(phone._id, 'spammer', 'First question about the phone?');
      await asked(shirt._id, 'spammer', 'Second question about the shirt?');
      const body = await refused(429, 'RATE_LIMITED', 'post', `/products/${own._id}/questions`, 'spammer', { question: 'Third question in a row?' });
      assert.ok(body.retryAfter > 0);
      // Another customer is not affected.
      await asked(own._id, 'nadia', 'Does the gift card expire?');
    } finally {
      process.env.QUESTION_RATE_LIMIT = MANY;
    }
  });

  it('ShopSphere’s own products notify the admins', async () => {
    const q = await asked(own._id, 'rahim', 'Can the gift card be used twice?');
    const note = await Notification.findOne({ user: ids.admin, type: 'new_question' }).lean();
    assert.equal(note?.link, `/admin/questions?status=all&question=${q.id}`);
    assert.equal(await Notification.countDocuments({ type: 'new_question', user: { $ne: ids.admin } }), 0);
  });
});

// ---------- The product page ----------

describe('the public questions list', () => {
  it('shows answered and pending questions newest first, with counts, and no private data', async () => {
    const a = await asked(phone._id, 'rahim', 'First question asked here?');
    await new Promise((r) => setTimeout(r, 5));
    const b = await asked(phone._id, 'karim', 'Second question asked here?');
    await ok('post', `/seller/questions/${a.id}/answer`, 'gadget', { answer: 'Yes, it does.' });
    const body = await list(phone._id);
    assert.deepEqual(body.questions.map((q: { id: string }) => q.id), [b.id, a.id]);
    assert.deepEqual(body.counts, { all: 2, answered: 1, pending: 1 });
    assert.equal(body.total, 2);
    const answered = body.questions[1];
    assert.equal(answered.status, 'answered');
    assert.deepEqual({ by: answered.answer.by, verified: answered.answer.verified, official: answered.answer.official, edited: answered.answer.edited }, { by: 'Gadget House', verified: true, official: false, edited: false });
    assert.equal(body.questions[0].answer, null);
    const text = JSON.stringify(body);
    for (const secret of ['@example.com', String(ids.rahim), String(ids.gadget), 'helpfulVotes', 'Ahmed']) assert.ok(!text.includes(secret), secret);
    assert.equal(body.questions[0].mine, false);
    assert.equal((await list(phone._id, '', 'karim')).questions[0].mine, true);
  });

  it('pages on the server', async () => {
    for (let i = 1; i <= 7; i++) await asked(phone._id, i % 2 ? 'rahim' : 'sumi', `Paged question number ${i}?`);
    const first = await list(phone._id, '?limit=3');
    assert.deepEqual([first.questions.length, first.total, first.pages, first.page], [3, 7, 3, 1]);
    const last = await list(phone._id, '?limit=3&page=3');
    assert.equal(last.questions.length, 1);
    const tooMany = await call('get', `/products/${phone._id}/questions?limit=500`);
    assert.ok(tooMany.status === 400 || tooMany.body.questions.length <= 20, JSON.stringify(tooMany.body));
  });

  it('searches the product’s questions and answers', async () => {
    const a = await asked(phone._id, 'rahim', 'How long does the battery last?');
    await asked(phone._id, 'karim', 'Is there a warranty card?');
    const c = await asked(phone._id, 'sumi', 'Does it charge fast?');
    await ok('post', `/seller/questions/${c.id}/answer`, 'gadget', { answer: 'Yes, 45W charging; the battery fills in an hour.' });
    const ids_ = (b: { questions: { id: string }[] }) => b.questions.map((q) => q.id).sort();
    assert.deepEqual(ids_(await list(phone._id, '?search=battery')), [a.id, c.id].sort());
    assert.deepEqual(ids_(await ok('get', `/products/${phone._id}/questions/search?q=BATTERY`)), [a.id, c.id].sort());
    // Regex characters are only text.
    assert.equal((await list(phone._id, '?search=.*')).total, 0);
  });

  it('sorts: oldest, answered first, unanswered first', async () => {
    const a = await asked(phone._id, 'rahim', 'Oldest question on the list?');
    await new Promise((r) => setTimeout(r, 5));
    const b = await asked(phone._id, 'karim', 'Middle question on the list?');
    await new Promise((r) => setTimeout(r, 5));
    const c = await asked(phone._id, 'sumi', 'Newest question on the list?');
    await ok('post', `/seller/questions/${b.id}/answer`, 'gadget', { answer: 'Answered this one.' });
    const order = async (sort: string) => (await list(phone._id, `?sort=${sort}`)).questions.map((q: { id: string }) => q.id);
    assert.deepEqual(await order('oldest'), [a.id, b.id, c.id]);
    assert.deepEqual(await order('answered'), [b.id, c.id, a.id]);
    assert.deepEqual(await order('unanswered'), [c.id, a.id, b.id]);
    const bad = await call('get', `/products/${phone._id}/questions?sort=$where`);
    assert.equal(bad.status, 400, JSON.stringify(bad.body));
  });

  it('a product that is no longer on sale shows no questions', async () => {
    await asked(phone._id, 'rahim', 'Question before it was removed?');
    await Product.updateOne({ _id: phone._id }, { $set: { isActive: false } });
    await refused(404, 'PRODUCT_NOT_FOUND', 'get', `/products/${phone._id}/questions`);
  });
});

// ---------- Answering ----------

describe('answering', () => {
  it('the seller answers; the customer is notified once; edits keep a history', async () => {
    const q = await asked(phone._id, 'rahim', 'Does the box include a charger?');
    const first = await ok('post', `/seller/questions/${q.id}/answer`, 'gadget', { answer: 'Yes, a 25W charger.' });
    assert.equal(first.question.status, 'answered');
    const note = await Notification.findOne({ user: ids.rahim, type: 'question_answered' }).lean();
    assert.equal(note?.link, `/product/${phone._id}#questions`);
    assert.match(String(note?.title), /Gadget House/);

    await refused(409, 'CONFLICT', 'post', `/seller/questions/${q.id}/answer`, 'gadget', { answer: 'Answering twice.' });
    const edited = await ok('put', `/seller/questions/${q.id}/answer`, 'gadget', { answer: 'Yes, a 25W fast charger and a cable.' });
    assert.equal(edited.question.answer.edited, true);
    const saved = await ProductQuestion.findById(q.id).lean();
    assert.equal(saved?.isEdited, true);
    assert.deepEqual(saved?.answerRevisions.map((r) => r.answer), ['Yes, a 25W charger.']);
    assert.equal(await Notification.countDocuments({ user: ids.rahim, type: 'question_answered' }), 1);
    const pub = (await list(phone._id)).questions[0];
    assert.equal(pub.answer.text, 'Yes, a 25W fast charger and a cable.');
    assert.equal(pub.answer.edited, true);
  });

  it('only the product’s own approved seller answers', async () => {
    const q = await asked(phone._id, 'rahim', 'Is the screen made of glass?');
    await refused(403, 'FORBIDDEN', 'post', `/seller/questions/${q.id}/answer`, 'fashion', { answer: 'Not my product.' });
    await refused(403, 'SELLER_NOT_APPROVED', 'post', `/seller/questions/${q.id}/answer`, 'pending', { answer: 'Not approved yet.' });
    await refused(403, 'FORBIDDEN', 'post', `/seller/questions/${q.id}/answer`, 'rahim', { answer: 'Customers can’t answer.' });
    await refused(401, 'NO_TOKEN', 'post', `/seller/questions/${q.id}/answer`, undefined, { answer: 'Guests can’t answer.' });
    await refused(403, 'FORBIDDEN', 'post', `/admin/questions/${q.id}/answer`, 'admin', { answer: 'Sellers answer their own.' });
    await refused(409, 'CONFLICT', 'put', `/seller/questions/${q.id}/answer`, 'gadget', { answer: 'Nothing to edit yet.' });
    assert.equal((await ProductQuestion.findById(q.id).lean())?.status, 'pending');
  });

  it('checks the answer length (5–2000 characters)', async () => {
    const q = await asked(phone._id, 'rahim', 'What is the weight of it?');
    await refused(400, 'VALIDATION_ERROR', 'post', `/seller/questions/${q.id}/answer`, 'gadget', { answer: 'Yes' });
    await refused(400, 'VALIDATION_ERROR', 'post', `/seller/questions/${q.id}/answer`, 'gadget', { answer: 'x'.repeat(2001) });
    await refused(404, 'NOT_FOUND', 'post', `/seller/questions/${new mongoose.Types.ObjectId()}/answer`, 'gadget', { answer: 'No such question.' });
  });

  it('admins answer for ShopSphere’s own products, as the official store', async () => {
    const q = await asked(own._id, 'rahim', 'Can the gift card be used online?');
    await refused(403, 'FORBIDDEN', 'post', `/seller/questions/${q.id}/answer`, 'gadget', { answer: 'Not mine to answer.' });
    await ok('post', `/admin/questions/${q.id}/answer`, 'admin', { answer: 'Yes, online and in the app.' });
    const pub = (await list(own._id)).questions[0];
    assert.deepEqual({ by: pub.answer.by, official: pub.answer.official, verified: pub.answer.verified }, { by: 'ShopSphere', official: true, verified: true });
    assert.equal(await Notification.countDocuments({ user: ids.rahim, type: 'question_answered' }), 1);
  });
});

// ---------- Seller Center ----------

describe('the seller’s questions', () => {
  it('lists only the seller’s own, with stats, filters, product options and search', async () => {
    const a = await asked(phone._id, 'rahim', 'Phone question number one?');
    await asked(phone._id, 'karim', 'Phone question number two?');
    const tablet = await product('Tab S', 'gadget');
    await asked(tablet._id, 'sumi', 'Tablet question about the pen?');
    await asked(shirt._id, 'rahim', 'Shirt question about the size?');
    await ok('post', `/seller/questions/${a.id}/answer`, 'gadget', { answer: 'Answered by Gadget House.' });
    await ProductQuestion.collection.updateOne({ _id: new mongoose.Types.ObjectId(a.id) }, { $set: { createdAt: new Date(Date.now() - 10 * 24 * 3600_000) } });

    const all = await ok('get', '/seller/questions', 'gadget');
    assert.equal(all.total, 3);
    assert.deepEqual(all.stats, { total: 3, unanswered: 2, answered: 1, recent: 2 });
    assert.deepEqual(all.products.map((p: { title: string }) => p.title), ['Galaxy Phone X', 'Tab S']);
    assert.ok(!JSON.stringify(all).includes('Shirt'));
    assert.ok(!JSON.stringify(all).includes('@example.com'));

    assert.equal((await ok('get', '/seller/questions?status=unanswered', 'gadget')).total, 2);
    assert.equal((await ok('get', '/seller/questions/unanswered', 'gadget')).total, 2);
    assert.equal((await ok('get', '/seller/questions?status=answered', 'gadget')).total, 1);
    assert.equal((await ok('get', '/seller/questions?status=recent', 'gadget')).total, 2);
    assert.equal((await ok('get', `/seller/questions?product=${tablet._id}`, 'gadget')).total, 1);
    assert.equal((await ok('get', '/seller/questions?search=pen', 'gadget')).total, 1);
    const oldest = await ok('get', '/seller/questions?sort=oldest', 'gadget');
    assert.equal(oldest.questions[0].id, a.id);
    assert.equal((await ok('get', '/seller/questions', 'fashion')).total, 1);
    await refused(403, 'FORBIDDEN', 'get', '/seller/questions', 'rahim');
  });

  it('sellers can’t delete questions', async () => {
    const q = await asked(phone._id, 'rahim', 'Can a seller delete this?');
    const res = await call('delete', `/seller/questions/${q.id}`, 'gadget');
    assert.ok([404, 405].includes(res.status), String(res.status));
    assert.equal(await ProductQuestion.countDocuments({ _id: q.id }), 1);
  });
});

// ---------- Helpful votes and reports ----------

describe('helpful votes', () => {
  it('one vote per account, toggled; the count is the server’s', async () => {
    const q = await asked(phone._id, 'rahim', 'Is it good for gaming?');
    assert.deepEqual(await ok('post', `/questions/${q.id}/helpful`, 'karim'), { success: true, helpful: 1, votedByMe: true });
    assert.deepEqual(await ok('post', `/questions/${q.id}/helpful`, 'sumi'), { success: true, helpful: 2, votedByMe: true });
    assert.deepEqual(await ok('post', `/questions/${q.id}/helpful`, 'karim'), { success: true, helpful: 1, votedByMe: false });
    // Many at once: still one vote.
    await Promise.all(Array.from({ length: 6 }, () => call('post', `/questions/${q.id}/helpful`, 'karim')));
    const saved = await ProductQuestion.findById(q.id).select('+helpfulVotes').lean();
    assert.equal(saved?.helpfulCount, saved?.helpfulVotes.length);
    assert.equal(new Set(saved?.helpfulVotes.map(String)).size, saved?.helpfulVotes.length);
    // The client can't set the count.
    await call('post', `/questions/${q.id}/helpful`, 'karim').send({ helpful: 99 });
    await call('post', `/questions/${q.id}/helpful`, 'karim').send({ helpful: 99 });
    assert.equal((await ProductQuestion.findById(q.id).lean())?.helpfulCount, 1);
    const mine = (await list(phone._id, '', 'sumi')).questions[0];
    assert.equal(mine.votedByMe, true);
    await refused(401, 'NO_TOKEN', 'post', `/questions/${q.id}/helpful`);
  });

  it('no votes for hidden questions', async () => {
    const q = await asked(phone._id, 'rahim', 'Will this question be hidden?');
    await ok('patch', `/admin/questions/${q.id}`, 'admin', { action: 'hide_question' });
    await refused(404, 'NOT_FOUND', 'post', `/questions/${q.id}/helpful`, 'karim');
    await refused(404, 'NOT_FOUND', 'post', '/questions/nope/helpful', 'karim');
  });
});

describe('reports', () => {
  it('reports a question or an answer once per account', async () => {
    const q = await asked(phone._id, 'rahim', 'Buy cheap followers here please?');
    await ok('post', `/questions/${q.id}/report`, 'karim', { target: 'question', reason: 'spam', note: 'Advert' });
    await refused(409, 'CONFLICT', 'post', `/questions/${q.id}/report`, 'karim', { target: 'question', reason: 'offensive' });
    await refused(403, 'FORBIDDEN', 'post', `/questions/${q.id}/report`, 'rahim', { target: 'question', reason: 'spam' });
    await refused(404, 'NOT_FOUND', 'post', `/questions/${q.id}/report`, 'karim', { target: 'answer', reason: 'misleading' });
    await refused(400, 'VALIDATION_ERROR', 'post', `/questions/${q.id}/report`, 'karim', { target: 'question', reason: 'boring' });
    await ok('post', `/seller/questions/${q.id}/answer`, 'gadget', { answer: 'We don’t sell that.' });
    await ok('post', `/questions/${q.id}/report`, 'karim', { target: 'answer', reason: 'misleading' });
    await refused(403, 'FORBIDDEN', 'post', `/questions/${q.id}/report`, 'gadget', { target: 'answer', reason: 'spam' });
    assert.equal((await ProductQuestion.findById(q.id).lean())?.openReports, 2);
  });
});

// ---------- Admin ----------

describe('moderation', () => {
  it('lists reported content; hiding keeps the record, is audited, and resolves the reports', async () => {
    const q = await asked(phone._id, 'rahim', 'Visit my shop for cheaper phones?');
    await asked(phone._id, 'karim', 'A normal question about the phone?');
    await ok('post', `/questions/${q.id}/report`, 'karim', { target: 'question', reason: 'spam' });
    await ok('post', `/questions/${q.id}/report`, 'sumi', { target: 'question', reason: 'irrelevant' });

    const reported = await ok('get', '/admin/questions', 'admin');
    assert.equal(reported.total, 1);
    assert.equal(reported.questions[0].reports.length, 2);
    assert.equal(reported.questions[0].shop, 'Gadget House');
    assert.deepEqual(reported.counts, { reported: 1, all: 2, hidden: 0, unanswered: 2 });
    await refused(403, 'FORBIDDEN', 'get', '/admin/questions', 'gadget');

    const hidden = await ok('patch', `/admin/questions/${q.id}`, 'admin', { action: 'hide_question', note: 'Advertising' });
    assert.equal(hidden.question.hidden, true);
    assert.equal((await list(phone._id)).total, 1);
    assert.equal((await ok('get', '/seller/questions', 'gadget')).total, 1);
    assert.equal(await ProductQuestion.countDocuments({ _id: q.id }), 1);
    assert.equal(await QuestionReport.countDocuments({ question: q.id, status: 'resolved' }), 2);
    assert.equal((await ok('get', '/admin/questions', 'admin')).total, 0);
    await waitFor(() => AuditLog.findOne({ action: 'question.moderated', resourceId: q.id }).lean(), 'audit record');
    await refused(400, 'VALIDATION_ERROR', 'patch', `/admin/questions/${q.id}`, 'admin', { action: 'delete' });

    // Its author still sees it, marked.
    const mine = await ok('get', '/questions/my-questions', 'rahim');
    assert.equal(mine.questions.find((m: { id: string }) => m.id === q.id).hidden, true);

    await ok('patch', `/admin/questions/${q.id}`, 'admin', { action: 'restore_question' });
    assert.equal((await list(phone._id)).total, 2);
    const saved = await ProductQuestion.findById(q.id).lean();
    assert.deepEqual(saved?.moderation.map((m) => m.action), ['hide_question', 'restore_question']);
  });

  it('hiding an answer shows the question as waiting; the seller may answer again', async () => {
    const q = await asked(phone._id, 'rahim', 'Is it an original product?');
    await ok('post', `/seller/questions/${q.id}/answer`, 'gadget', { answer: 'Call 017 for a discount!' });
    await ok('post', `/questions/${q.id}/report`, 'karim', { target: 'answer', reason: 'spam' });
    await ok('patch', `/admin/questions/${q.id}`, 'admin', { action: 'hide_answer' });
    const pub = (await list(phone._id)).questions[0];
    assert.deepEqual([pub.status, pub.answer], ['pending', null]);
    await ok('post', `/seller/questions/${q.id}/answer`, 'gadget', { answer: 'Yes, 100% original with warranty.' });
    const saved = await ProductQuestion.findById(q.id).lean();
    assert.equal(saved?.answerRevisions[0].answer, 'Call 017 for a discount!');
    assert.equal((await list(phone._id)).questions[0].answer.text, 'Yes, 100% original with warranty.');
    // Still one "answered" notification.
    assert.equal(await Notification.countDocuments({ user: ids.rahim, type: 'question_answered' }), 1);
  });

  it('dismissing reports keeps the content', async () => {
    const q = await asked(phone._id, 'rahim', 'Is this a fair question to ask?');
    await ok('post', `/questions/${q.id}/report`, 'karim', { target: 'question', reason: 'other' });
    await ok('patch', `/admin/questions/${q.id}`, 'admin', { action: 'dismiss_reports' });
    assert.equal((await ProductQuestion.findById(q.id).lean())?.openReports, 0);
    assert.equal(await QuestionReport.countDocuments({ status: 'dismissed' }), 1);
    assert.equal((await list(phone._id)).total, 1);
  });
});

// ---------- The customer's own ----------

describe('my questions', () => {
  it('lists the signed-in customer’s questions only, with the product', async () => {
    await asked(phone._id, 'rahim', 'Mine about the phone?');
    await asked(shirt._id, 'rahim', 'Mine about the shirt?');
    await asked(phone._id, 'karim', 'Someone else’s question?');
    await Product.updateOne({ _id: shirt._id }, { $set: { status: 'archived' } });
    const body = await ok('get', '/questions/my-questions', 'rahim');
    assert.equal(body.total, 2);
    const byTitle = Object.fromEntries(body.questions.map((q: { product: { title: string; id: string | null } }) => [q.product.title, q.product.id]));
    assert.deepEqual(byTitle, { 'Galaxy Phone X': String(phone._id), 'Cotton Shirt': null });
    await refused(403, 'FORBIDDEN', 'get', '/questions/my-questions', 'gadget');
  });
});

// ---------- Closed accounts ----------

describe('closed accounts', () => {
  it('unanswered questions and votes go; answered ones stay without a name', async () => {
    const user = await User.create({ name: 'Leaving Customer', email: 'leaving@example.com', password: PASSWORD, isEmailVerified: true });
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'leaving@example.com', password: PASSWORD });
    const token = login.body.data.accessToken;
    const as = (method: 'post', url: string, body?: object) => request(app)[method](`/api/v1${url}`).set('Authorization', `Bearer ${token}`).send(body);
    const a = (await as('post', `/products/${phone._id}/questions`, { question: 'Answered before I left?' })).body.question;
    await as('post', `/products/${phone._id}/questions`, { question: 'Unanswered when I left?' });
    await ok('post', `/seller/questions/${a.id}/answer`, 'gadget', { answer: 'Yes, answered.' });
    const other = await asked(phone._id, 'rahim', 'Someone else’s question here?');
    await as('post', `/questions/${other.id}/helpful`);

    await forgetQuestionsOf(user._id as mongoose.Types.ObjectId);
    await User.updateOne({ _id: user._id }, { $set: { name: 'Deleted user', deletedAt: new Date(), isActive: false } });
    const body = await list(phone._id);
    assert.equal(body.total, 2);
    const kept = body.questions.find((q: { id: string }) => q.id === a.id);
    assert.equal(kept.askedBy, 'ShopSphere customer');
    assert.equal(body.questions.find((q: { id: string }) => q.id === other.id).helpful, 0);
  });
});
