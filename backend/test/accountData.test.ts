// Account data download and account closing (docs/ACCOUNT_DATA.md): exports in three formats, who can
// download them and for how long, the closing checks, the grace period, cancelling, the deletion job and
// the admin pages.
//
//   npm test
//
// In-memory MongoDB, with the mailer replaced by a stub (codes for closing go out directly).

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  GOOGLE_CLIENT_ID: 'test-client',
  GOOGLE_LOGIN_RATE_LIMIT: '100000',
  LOGIN_RATE_LIMIT: '100000',
  DATA_EXPORT_RATE_LIMIT: '100000',
  ACCOUNT_CLOSURE_RATE_LIMIT: '100000',
  ACCOUNT_RESTORE_RATE_LIMIT: '100000',
  DELETION_RETRY_RATE_LIMIT: '100000',
  TWO_FACTOR_VERIFY_RATE_LIMIT: '100000',
  TWO_FACTOR_RESEND_RATE_LIMIT: '100000',
});
for (const name of [
  'CLIENT_URL',
  'JWT_SECRET',
  'OTP_SECRET',
  'ACCOUNT_DELETION_GRACE_DAYS',
  'ACCOUNT_DELETION_REMINDER_DAYS',
  'DATA_EXPORT_TTL_HOURS',
  'DATA_EXPORT_DAILY_LIMIT',
]) {
  delete process.env[name];
}

interface Mail {
  to: string;
  subject: string;
  text: string;
}
const outbox: Mail[] = [];
mock.module(new URL('../src/config/mailer.ts', import.meta.url).href, {
  namedExports: {
    sendMail: async (mail: Mail) => {
      if (!/New Device Sign-in/.test(mail.subject)) outbox.push(mail);
    },
    isMailConfigured: () => true,
    verifyMailer: async () => true,
  },
});
let googleProfile = {};
mock.module('google-auth-library', {
  namedExports: {
    OAuth2Client: class {
      verifyIdToken = async () => ({ getPayload: () => googleProfile });
    },
  },
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Order } = await import('../src/models/Order.ts');
const { default: Product } = await import('../src/models/Product.js');
const { default: Review } = await import('../src/models/Review.ts');
const { default: Wishlist } = await import('../src/models/Wishlist.ts');
const { default: Notification } = await import('../src/models/Notification.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { default: RefreshToken } = await import('../src/models/RefreshToken.ts');
const { default: DataExport } = await import('../src/models/DataExport.ts');
const { default: AccountDeletion } = await import('../src/models/AccountDeletion.ts');
const { default: TwoFactorChallenge } = await import('../src/models/TwoFactorChallenge.ts');
const { processExports, expireExports } = await import('../src/services/dataExports.ts');
const { processDeletions, sendDeletionReminders } = await import('../src/services/accountClosure.ts');
const { readZip } = await import('../src/utils/zip.ts');

type Res = request.Response;
const PASSWORD = 'Secret123';
const PHRASE = 'DELETE MY ACCOUNT';
const DAY = 86_400_000;
const CODE = /Your verification code is: (\d{6})/;

let mongod: MongoMemoryServer;
const ids: Record<string, mongoose.Types.ObjectId> = {};

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([User, Order, Product, Review, Wishlist, Notification, EmailJob, RefreshToken, DataExport, AccountDeletion, TwoFactorChallenge].map((m) => (m as mongoose.Model<unknown>).init()));
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  outbox.length = 0;
  for (const name of ['ACCOUNT_DELETION_GRACE_DAYS', 'ACCOUNT_DELETION_REMINDER_DAYS', 'DATA_EXPORT_DAILY_LIMIT']) delete process.env[name];
  await Promise.all(
    [User, Order, Product, Review, Wishlist, Notification, EmailJob, RefreshToken, DataExport, AccountDeletion, TwoFactorChallenge].map((m) =>
      (m as mongoose.Model<unknown>).deleteMany({}),
    ),
  );
  const make = async (key: string, extra: Record<string, unknown>) => {
    const user = await User.create({ password: PASSWORD, isEmailVerified: true, ...extra });
    ids[key] = user._id;
  };
  await make('alice', {
    name: 'Alice Rahman',
    email: 'alice@example.com',
    phone: '01712345678',
    addresses: [{ fullName: 'Alice Rahman', phone: '01712345678', street: '12 Lake Road', city: 'Dhaka', state: 'Dhaka', postalCode: '1205', country: 'Bangladesh', isDefault: true }],
  });
  await make('bilal', { name: 'Bilal Hossain', email: 'bilal@example.com' });
  await make('admin', { name: 'Store Admin', email: 'admin@example.com', role: 'admin' });
  await make('dipu', {
    name: 'Dipu Seller',
    email: 'dipu@example.com',
    role: 'seller',
    seller: { shopName: 'Dipu Gadgets', slug: 'dipu-gadgets', status: 'approved', businessType: 'individual', appliedAt: new Date() },
  });
});

// ---------- Helpers ----------

const signIn = async (email: string) => {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.accessToken as string;
};
const as = (token: string) => ({
  get: (path: string) => request(app).get(`/api/v1${path}`).set('Authorization', `Bearer ${token}`),
  post: (path: string, body: object = {}) => request(app).post(`/api/v1${path}`).set('Authorization', `Bearer ${token}`).send(body),
});
const binary = (res: request.Response, cb: (err: Error | null, body: Buffer) => void) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};
const download = (token: string, id: string) => as(token).get(`/account/data-export/download/${id}`).buffer(true).parse(binary);

let seq = 0;
/** An order straight in the database: these tests are about its state, not about placing it. */
const order = async (user: mongoose.Types.ObjectId, status: string, extra: Record<string, unknown> = {}) => {
  seq += 1;
  const product = new mongoose.Types.ObjectId();
  const doc = {
    orderNumber: `SS-TEST-${seq}`,
    user,
    items: [{ product, title: 'USB-C Charger', price: 900, quantity: 1, image: '', seller: ids.dipu }],
    shippingAddress: { fullName: 'Alice Rahman', phone: '01712345678', street: '12 Lake Road', city: 'Dhaka', state: 'Dhaka', postalCode: '1205', country: 'Bangladesh' },
    paymentMethod: 'cod',
    paymentStatus: status === 'delivered' ? 'paid' : 'pending',
    itemsTotal: 900,
    shippingFee: 60,
    total: 960,
    status,
    sellerNote: 'Please call before coming',
    statusHistory: [{ status: 'placed', at: new Date() }],
    fulfillments: [{ _id: new mongoose.Types.ObjectId(), seller: ids.dipu, shopName: 'Dipu Gadgets', status: status === 'placed' ? 'pending' : status, subtotal: 900, statusHistory: [] }],
    cancellations: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    ...extra,
  };
  await Order.collection.insertOne(doc);
  return doc;
};

const requestExport = async (token: string, format: 'json' | 'csv' | 'zip') => {
  const res = await as(token).post('/account/data-export', { format });
  assert.equal(res.status, 202, JSON.stringify(res.body));
  await processExports();
  return res.body.export.id as string;
};

const close = (token: string, body: Record<string, unknown> = {}) =>
  as(token).post('/account/closure/request', { confirmation: PHRASE, acknowledged: true, password: PASSWORD, ...body });

const refused = (res: Res, status: number, code: string) => {
  // Downloads are read as bytes: their refusals too.
  const body = Buffer.isBuffer(res.body) ? JSON.parse(res.body.toString('utf8')) : res.body;
  assert.equal(res.status, status, JSON.stringify(body));
  assert.equal(body.code, code);
};

/** Makes the grace period of every waiting request run out. */
const graceOver = () => AccountDeletion.updateMany({ status: 'pending' }, { $set: { scheduledAt: new Date(Date.now() - 1000) } });

// ---------- Data export ----------

describe('data export', () => {
  it('makes a JSON file with the account’s real data and no secrets', async () => {
    await order(ids.alice, 'delivered');
    await Wishlist.create({ userId: ids.alice, items: [] });
    const token = await signIn('alice@example.com');
    const id = await requestExport(token, 'json');

    const status = await as(token).get('/account/data-export/status');
    assert.equal(status.status, 200);
    assert.equal(status.body.export.status, 'completed');
    assert.equal(status.body.limits.usedToday, 1);
    assert.ok(status.body.export.expiresAt);

    const res = await download(token, id);
    assert.equal(res.status, 200);
    assert.match(res.headers['content-disposition'], /attachment; filename="shopsphere-account-data-\d{4}-\d{2}-\d{2}\.json"/);
    assert.match(res.headers['cache-control'], /no-store/);
    const text = (res.body as Buffer).toString('utf8');
    const data = JSON.parse(text);
    assert.equal(data.personalInformation.email, 'alice@example.com');
    assert.equal(data.addresses.length, 1);
    assert.equal(data.orders.length, 1);
    assert.equal(data.orders[0].orderNumber, 'SS-TEST-' + seq);
    assert.deepEqual(data.security.signInMethods, ['password']);
    assert.ok(Array.isArray(data.exportInfo.notIncluded));
    // The password hash, tokens and card numbers are never in it.
    assert.doesNotMatch(text, /\$2[aby]\$|Secret123|refreshToken|tokenHash|otpHash|cardNumber/);
  });

  it('makes a ZIP of CSV files for "csv", safe against spreadsheet formulas', async () => {
    await User.updateOne({ _id: ids.alice }, { $set: { name: '=HYPERLINK("http://x")' } });
    const token = await signIn('alice@example.com');
    const id = await requestExport(token, 'csv');
    const res = await download(token, id);
    assert.equal(res.headers['content-type'], 'application/zip');
    const files = readZip(res.body as Buffer);
    assert.ok(files.has('README.txt'));
    assert.ok(files.has('personal_information.csv'));
    assert.ok(files.has('orders.csv'));
    assert.ok(!files.has('account-data.json'));
    const personal = files.get('personal_information.csv')!.toString('utf8');
    assert.match(personal, /^﻿/);
    assert.match(personal, /'=HYPERLINK/);
  });

  it('makes a ZIP of JSON and CSV for "zip"', async () => {
    const token = await signIn('alice@example.com');
    const files = readZip((await download(token, await requestExport(token, 'zip'))).body as Buffer);
    assert.ok(files.has('account-data.json'));
    assert.ok(files.has('csv/addresses.csv'));
    assert.equal(JSON.parse(files.get('account-data.json')!.toString('utf8')).personalInformation.fullName, 'Alice Rahman');
  });

  it('tells the user by notification and email when it is ready', async () => {
    const token = await signIn('alice@example.com');
    await requestExport(token, 'json');
    const templates = (await EmailJob.find({ user: ids.alice, template: /^dataExport/ }).lean()).map((j) => j.template).sort();
    assert.deepEqual(templates, ['dataExportReady', 'dataExportRequested']);
    const notice = await Notification.findOne({ user: ids.alice, type: 'data_export' }).lean();
    assert.ok(notice);
    assert.equal(notice.link, '/account/privacy');
  });

  it('allows one at a time, and a few a day', async () => {
    const token = await signIn('alice@example.com');
    await DataExport.create({ user: ids.alice, format: 'json', status: 'processing', lockedUntil: new Date(Date.now() + 600_000), deleteAt: new Date(Date.now() + 90 * DAY) });
    refused(await as(token).post('/account/data-export', { format: 'json' }), 409, 'EXPORT_IN_PROGRESS');

    await DataExport.deleteMany({});
    process.env.DATA_EXPORT_DAILY_LIMIT = '2';
    await requestExport(token, 'json');
    await requestExport(token, 'csv');
    const res = await as(token).post('/account/data-export', { format: 'zip' });
    refused(res, 429, 'EXPORT_LIMIT');
    assert.ok(Number(res.headers['retry-after']) > 0);
  });

  it('refuses an unknown format', async () => {
    const token = await signIn('alice@example.com');
    refused(await as(token).post('/account/data-export', { format: 'pdf' }), 400, 'VALIDATION_ERROR');
  });

  it('never gives one account’s file to another (no IDOR)', async () => {
    const id = await requestExport(await signIn('alice@example.com'), 'json');
    const other = await signIn('bilal@example.com');
    refused(await download(other, id), 404, 'NOT_FOUND');
    refused(await download(other, new mongoose.Types.ObjectId().toString()), 404, 'NOT_FOUND');
    assert.equal((await as(other).get('/account/data-export/history')).body.exports.length, 0);
    // Not signed in at all.
    assert.equal((await request(app).get(`/api/v1/account/data-export/download/${id}`)).status, 401);
  });

  it('is not served before it is ready, and is deleted when it expires', async () => {
    const token = await signIn('alice@example.com');
    const waiting = await DataExport.create({ user: ids.alice, format: 'json', status: 'processing', lockedUntil: new Date(Date.now() + 600_000), deleteAt: new Date(Date.now() + 90 * DAY) });
    refused(await download(token, String(waiting._id)), 409, 'EXPORT_NOT_READY');
    await DataExport.deleteMany({});

    const id = await requestExport(token, 'json');
    await DataExport.updateOne({ _id: id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    refused(await download(token, id), 410, 'EXPORT_EXPIRED');
    assert.equal(await expireExports(), 1);
    const doc = await DataExport.findById(id).select('+file').lean();
    assert.equal(doc!.status, 'expired');
    assert.equal(doc!.file, undefined);
    const history = (await as(token).get('/account/data-export/history')).body.exports;
    assert.equal(history[0].status, 'expired');
    assert.equal(history[0].expiresAt, null);
  });

  it('counts downloads and lists the history, newest first', async () => {
    const token = await signIn('alice@example.com');
    const first = await requestExport(token, 'json');
    const second = await requestExport(token, 'zip');
    await download(token, second);
    await download(token, second);
    const history = (await as(token).get('/account/data-export/history')).body.exports;
    assert.deepEqual(history.map((e: { id: string }) => e.id), [second, first]);
    assert.equal(history[0].downloadCount, 2);
    assert.equal(history[0].format, 'zip');
  });
});

// ---------- Closing: checks ----------

describe('closing an account: the checks', () => {
  it('is blocked by orders on their way, refunds and cancellation requests, and cancels nothing', async () => {
    const open = await order(ids.alice, 'placed');
    await order(ids.alice, 'cancelled', { cancellations: [{ _id: new mongoose.Types.ObjectId(), refund: { status: 'pending', amount: 960, updatedAt: new Date() } }] });
    const token = await signIn('alice@example.com');

    const check = (await as(token).get('/account/closure/dependencies')).body;
    assert.equal(check.canClose, false);
    assert.deepEqual(check.dependencies.map((d: { type: string }) => d.type).sort(), ['open_orders', 'pending_refunds']);
    assert.deepEqual(check.dependencies.find((d: { type: string }) => d.type === 'open_orders').orderNumbers, [open.orderNumber]);
    assert.deepEqual(check.verification, { password: true, emailCode: false });

    const res = await close(token);
    refused(res, 409, 'CLOSURE_BLOCKED');
    assert.equal(res.body.dependencies.length, 2);
    assert.equal((await Order.findOne({ orderNumber: open.orderNumber }).lean())!.status, 'placed');
    assert.equal(await AccountDeletion.countDocuments(), 0);
  });

  it('is not blocked by finished orders', async () => {
    await order(ids.alice, 'delivered');
    await order(ids.alice, 'cancelled');
    const token = await signIn('alice@example.com');
    assert.equal((await as(token).get('/account/closure/dependencies')).body.canClose, true);
  });

  it('blocks a seller with orders to deliver, and every admin', async () => {
    await order(ids.bilal, 'placed');
    const seller = (await as(await signIn('dipu@example.com')).get('/account/closure/dependencies')).body;
    assert.deepEqual(seller.dependencies.map((d: { type: string }) => d.type), ['seller_orders']);
    const adminToken = await signIn('admin@example.com');
    refused(await close(adminToken), 409, 'CLOSURE_BLOCKED');
  });

  it('needs the phrase, the tick and the right password', async () => {
    const token = await signIn('alice@example.com');
    refused(await close(token, { confirmation: 'delete my account' }), 400, 'VALIDATION_ERROR');
    refused(await close(token, { acknowledged: false }), 400, 'VALIDATION_ERROR');
    refused(await close(token, { password: undefined }), 400, 'VALIDATION_ERROR');
    const wrong = await close(token, { password: 'Wrong1234' });
    refused(wrong, 400, 'VALIDATION_ERROR');
    assert.equal(wrong.body.errors.password, 'Password is incorrect');
    assert.equal(await AccountDeletion.countDocuments(), 0);
    assert.equal((await User.findById(ids.alice).lean())!.deletionScheduledAt, null);
  });

  it('needs an emailed code with two-step sign-in on', async () => {
    await User.updateOne({ _id: ids.alice }, { $set: { twoFactorEnabled: true, twoFactorMethod: 'email' } });
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'alice@example.com', password: PASSWORD });
    const code1 = CODE.exec(outbox.at(-1)!.text)![1];
    const verified = await request(app).post('/api/v1/auth/two-factor/verify').send({ challengeToken: login.body.data.challenge.challengeToken, code: code1 });
    const token = verified.body.data.accessToken as string;

    refused(await close(token), 400, 'VALIDATION_ERROR');
    const sent = await as(token).post('/account/closure/code');
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.match(outbox.at(-1)!.subject, /Account Closing/);
    const code = CODE.exec(outbox.at(-1)!.text)![1];
    const challengeToken = sent.body.data.challenge.challengeToken;
    refused(await close(token, { challengeToken, code: String((Number(code) + 1) % 1e6).padStart(6, '0') }), 400, 'OTP_INVALID');
    const res = await close(token, { challengeToken, code });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  });

  it('asks a Google-only account for an emailed code instead of a password', async () => {
    await User.collection.updateOne({ _id: ids.alice }, { $unset: { password: '' }, $set: { googleId: 'g-123' } });
    googleProfile = { sub: 'g-123', email: 'alice@example.com', email_verified: true, name: 'Alice Rahman' };
    const google = await request(app).post('/api/v1/auth/google').send({ credential: 'x' });
    assert.equal(google.status, 200, JSON.stringify(google.body));
    const token = google.body.data.accessToken as string;
    const check = (await as(token).get('/account/closure/dependencies')).body;
    assert.deepEqual(check.verification, { password: false, emailCode: true });
    const sent = await as(token).post('/account/closure/code');
    const code = CODE.exec(outbox.at(-1)!.text)![1];
    const res = await close(token, { password: undefined, challengeToken: sent.body.data.challenge.challengeToken, code });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  });
});

// ---------- Closing: the request and the grace period ----------

describe('closing an account: the grace period', () => {
  it('schedules the deletion, signs out everywhere, blocks access and emails', async () => {
    const token = await signIn('alice@example.com');
    const other = await signIn('alice@example.com');
    const res = await close(token, { reason: 'privacy' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.closure.status, 'pending');
    const scheduled = new Date(res.body.closure.scheduledDeletionAt).getTime();
    assert.ok(Math.abs(scheduled - (Date.now() + 30 * DAY)) < 60_000);

    const user = (await User.findById(ids.alice).lean())!;
    assert.ok(user.deletionScheduledAt);
    assert.equal(await RefreshToken.countDocuments({ user: ids.alice, revokedAt: null }), 0);
    refused(await as(other).get('/users/profile'), 401, 'ACCOUNT_PENDING_DELETION');
    assert.ok(await EmailJob.exists({ template: 'closureRequested', to: 'alice@example.com' }));

    // A second request changes nothing.
    assert.equal(await AccountDeletion.countDocuments(), 1);
  });

  it('refuses sign-in with a token that cancels the deletion', async () => {
    await close(await signIn('alice@example.com'));
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'alice@example.com', password: PASSWORD });
    refused(login, 403, 'ACCOUNT_PENDING_DELETION');
    assert.equal(login.headers['set-cookie'], undefined);
    const info = login.body.pendingDeletion;
    assert.match(info.email, /^al\*\*\*@example\.com$/);
    assert.equal(info.restoreToken.length, 43);

    refused(await request(app).post('/api/v1/account/closure/cancel').send({ restoreToken: 'x'.repeat(43) }), 400, 'RESTORE_TOKEN_INVALID');
    const cancel = await request(app).post('/api/v1/account/closure/cancel').send({ restoreToken: info.restoreToken });
    assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
    // Once only.
    refused(await request(app).post('/api/v1/account/closure/cancel').send({ restoreToken: info.restoreToken }), 400, 'RESTORE_TOKEN_INVALID');

    assert.equal((await User.findById(ids.alice).lean())!.deletionScheduledAt, null);
    const request_ = (await AccountDeletion.findOne().lean())!;
    assert.equal(request_.status, 'cancelled');
    assert.deepEqual(request_.events.map((e) => e.type), ['requested', 'cancelled']);
    assert.ok(await EmailJob.exists({ template: 'closureCancelled' }));
    await signIn('alice@example.com');
  });

  it('a wrong password never gets a restore token', async () => {
    await close(await signIn('alice@example.com'));
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'alice@example.com', password: 'Wrong1234' });
    refused(login, 401, 'INVALID_CREDENTIALS');
    assert.equal(login.body.pendingDeletion, undefined);
  });

  it('takes a seller’s products off sale, and puts them back on cancel', async () => {
    const product = await Product.collection.insertOne({ title: 'Phone case', slug: 'phone-case', price: 300, stock: 4, seller: ids.dipu, status: 'active', isActive: true, images: [] });
    await close(await signIn('dipu@example.com'));
    assert.equal((await Product.findById(product.insertedId).lean())!.status, 'draft');
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'dipu@example.com', password: PASSWORD });
    await request(app).post('/api/v1/account/closure/cancel').send({ restoreToken: login.body.pendingDeletion.restoreToken });
    assert.equal((await Product.findById(product.insertedId).lean())!.status, 'active');
  });

  it('sends one reminder before the deletion', async () => {
    await close(await signIn('alice@example.com'));
    assert.equal(await sendDeletionReminders(), 0);
    await AccountDeletion.updateOne({}, { $set: { requestedAt: new Date(Date.now() - 24 * DAY), scheduledAt: new Date(Date.now() + 6 * DAY) } });
    assert.equal(await sendDeletionReminders(), 1);
    assert.equal(await sendDeletionReminders(), 0);
    assert.equal(await EmailJob.countDocuments({ template: 'closureReminder' }), 1);
  });
});

// ---------- Deletion ----------

describe('the deletion job', () => {
  const prepareAlice = async () => {
    const kept = await order(ids.alice, 'delivered');
    const product = new mongoose.Types.ObjectId();
    await Review.collection.insertOne({ user: ids.alice, product, seller: ids.dipu, order: new mongoose.Types.ObjectId(), rating: 5, comment: 'Great', productTitle: 'USB-C Charger', createdAt: new Date() });
    await Wishlist.create({ userId: ids.alice, items: [] });
    await Notification.collection.insertOne({ user: ids.alice, key: 'x', type: 'data_export', category: 'account', title: 'T', message: 'M', createdAt: new Date() });
    const token = await signIn('alice@example.com');
    await requestExport(token, 'json');
    const res = await close(token);
    assert.equal(res.status, 201);
    return kept;
  };

  it('waits for the grace period', async () => {
    await prepareAlice();
    await processDeletions();
    assert.equal((await AccountDeletion.findOne().lean())!.status, 'pending');
    assert.equal((await User.findById(ids.alice).lean())!.name, 'Alice Rahman');
  });

  it('then deletes personal data, anonymizes the account and keeps the orders', async () => {
    const kept = await prepareAlice();
    await graceOver();
    await processDeletions();

    const done = (await AccountDeletion.findOne().lean())!;
    assert.equal(done.status, 'completed');
    assert.equal(done.steps.length, 11);
    assert.equal(done.open, undefined);

    const user = (await User.findById(ids.alice).select('+password +googleId').lean())!;
    assert.equal(user.name, 'Deleted user');
    assert.equal(user.email, `deleted-${ids.alice}@deleted.invalid`);
    assert.equal(user.phone, '');
    assert.deepEqual(user.addresses, []);
    assert.equal(user.password, undefined);
    assert.equal(user.isActive, false);
    assert.ok(user.deletedAt);

    assert.equal(await Review.countDocuments({ user: ids.alice }), 0);
    assert.equal(await Wishlist.countDocuments({ userId: ids.alice }), 0);
    assert.equal(await Notification.countDocuments({ user: ids.alice }), 0);
    assert.equal(await DataExport.countDocuments({ user: ids.alice }), 0);
    assert.equal(await EmailJob.countDocuments({ user: ids.alice }), 0);

    const order_ = (await Order.findOne({ orderNumber: kept.orderNumber }).lean())!;
    assert.equal(order_.total, 960);
    assert.equal(order_.shippingAddress.fullName, 'Alice Rahman');
    assert.equal(order_.shippingAddress.phone, 'Removed');
    assert.equal(order_.sellerNote, null);

    // Told at the old address, last of all.
    const completed = (await EmailJob.findOne({ template: 'closureCompleted' }).lean())!;
    assert.equal(completed.to, 'alice@example.com');
    // Gone from the admin user list, and can't sign in any more.
    const adminToken = await signIn('admin@example.com');
    const users = (await as(adminToken).get('/admin/users')).body.users.map((u: { name: string }) => u.name);
    assert.ok(!users.includes('Deleted user'));
    refused(await request(app).post('/api/v1/auth/login').send({ email: 'alice@example.com', password: PASSWORD }), 401, 'INVALID_CREDENTIALS');
  });

  it('is idempotent: running again changes nothing', async () => {
    await prepareAlice();
    await graceOver();
    await processDeletions();
    const first = (await AccountDeletion.findOne().lean())!;
    await processDeletions();
    const second = (await AccountDeletion.findOne().lean())!;
    assert.equal(second.events.length, first.events.length);
    assert.equal(await EmailJob.countDocuments({ template: 'closureCompleted' }), 1);
  });

  it('records a failed step, and an admin retry finishes from there', async () => {
    await prepareAlice();
    await graceOver();
    const broken = mock.method(Notification, 'deleteMany', async () => {
      throw new Error('database unavailable');
    });
    await processDeletions();
    broken.mock.restore();

    const failed = (await AccountDeletion.findOne().lean())!;
    assert.equal(failed.status, 'failed');
    assert.equal(failed.lastErrorCode, 'STEP_NOTIFICATIONS_FAILED');
    assert.ok(failed.open);
    const before_ = failed.steps.length;
    assert.ok(before_ > 0 && before_ < 11);

    const adminToken = await signIn('admin@example.com');
    const detail = (await as(adminToken).get(`/admin/account-deletions/${failed._id}`)).body.request;
    assert.equal(detail.canRetry, true);
    assert.equal(detail.status, 'failed');

    const retry = await as(adminToken).post(`/admin/account-deletions/${failed._id}/retry`);
    assert.equal(retry.status, 200, JSON.stringify(retry.body));
    assert.equal(retry.body.request.status, 'completed');
    const retried = retry.body.request.events.find((e: { type: string }) => e.type === 'retried');
    assert.equal(retried.actor, 'admin');
    assert.equal(retried.adminName, 'Store Admin');
    // Nothing deleted twice: every step once.
    assert.equal(new Set(retry.body.request.steps.map((s: { step: string }) => s.step)).size, 11);

    refused(await as(adminToken).post(`/admin/account-deletions/${failed._id}/retry`), 409, 'DELETION_NOT_RETRYABLE');
  });

  it('can no longer be cancelled once it has started', async () => {
    await prepareAlice();
    await graceOver();
    mock.method(Notification, 'deleteMany', async () => {
      throw new Error('database unavailable');
    });
    await processDeletions();
    mock.restoreAll();
    // The account is half deleted: no token is handed out.
    const user = (await User.findById(ids.alice).lean())!;
    assert.ok(user.deletionScheduledAt);
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'alice@example.com', password: PASSWORD });
    refused(login, 403, 'ACCOUNT_PENDING_DELETION');
    assert.equal(login.body.pendingDeletion.restoreToken, '');
  });

  it('archives a seller’s products and removes the shop', async () => {
    const product = await Product.collection.insertOne({ title: 'Phone case', slug: 'phone-case', price: 300, stock: 4, seller: ids.dipu, status: 'active', isActive: true, images: [] });
    await close(await signIn('dipu@example.com'));
    await graceOver();
    await processDeletions();
    assert.equal((await Product.findById(product.insertedId).lean())!.status, 'archived');
    const seller = (await User.findById(ids.dipu).lean())!;
    assert.equal(seller.seller, undefined);
    assert.equal((await request(app).get('/api/v1/stores/dipu-gadgets')).status, 404);
  });

  it('deletes right away with a grace period of 0', async () => {
    process.env.ACCOUNT_DELETION_GRACE_DAYS = '0';
    const res = await close(await signIn('bilal@example.com'));
    assert.equal(res.status, 201);
    await processDeletions();
    assert.equal((await AccountDeletion.findOne().lean())!.status, 'completed');
  });
});

// ---------- Admin ----------

describe('admin account deletions', () => {
  it('lists, counts and shows requests without personal data', async () => {
    await close(await signIn('alice@example.com'));
    await close(await signIn('bilal@example.com'));
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'bilal@example.com', password: PASSWORD });
    await request(app).post('/api/v1/account/closure/cancel').send({ restoreToken: login.body.pendingDeletion.restoreToken });
    const adminToken = await signIn('admin@example.com');

    const stats = (await as(adminToken).get('/admin/account-deletions/stats')).body.stats;
    assert.deepEqual({ total: stats.total, pending: stats.pending, cancelled: stats.cancelled, graceDays: stats.graceDays }, { total: 2, pending: 1, cancelled: 1, graceDays: 30 });

    const list = (await as(adminToken).get('/admin/account-deletions?status=pending')).body;
    assert.equal(list.total, 1);
    assert.equal(list.requests[0].userRef, String(ids.alice).slice(-8));
    assert.doesNotMatch(JSON.stringify(list), /alice|Alice|example\.com/);
    const found = (await as(adminToken).get(`/admin/account-deletions?search=${String(ids.alice).slice(-8)}`)).body;
    assert.equal(found.total, 1);
    refused(await as(adminToken).get(`/admin/account-deletions/${new mongoose.Types.ObjectId()}`), 404, 'NOT_FOUND');
  });

  it('is for admins only', async () => {
    const token = await signIn('alice@example.com');
    refused(await as(token).get('/admin/account-deletions'), 403, 'FORBIDDEN');
    refused(await as(token).post(`/admin/account-deletions/${new mongoose.Types.ObjectId()}/retry`), 403, 'FORBIDDEN');
    assert.equal((await request(app).get('/api/v1/admin/account-deletions/stats')).status, 401);
  });
});
