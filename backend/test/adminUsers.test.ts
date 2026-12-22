// Admin user management: the list with search, filters, sorting and pages, the statistics, one account's
// details, and blocking / unblocking (docs/USER_MANAGEMENT.md).
//
//   npm test
//
// In-memory MongoDB.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { AdminUser } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: '100000',
  USER_STATUS_RATE_LIMIT: '100000',
});
for (const name of ['EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'CLIENT_URL', 'JWT_SECRET']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: AdminAuditLog } = await import('../src/models/AdminAuditLog.ts');
const { default: Order } = await import('../src/models/Order.ts');
const { default: RefreshToken } = await import('../src/models/RefreshToken.ts');
const { default: User } = await import('../src/models/User.js');
const { backfillLastLogins } = await import('../src/services/adminUsers.ts');

const PASSWORD = 'Secret123';
const DAY = 86_400_000;
let mongod: MongoMemoryServer;
const ids: Record<string, string> = {};
let adminToken = '';

const PEOPLE = [
  { key: 'admin', name: 'Store Admin', email: 'admin@example.com', phone: '01711000000', role: 'admin', days: 400 },
  { key: 'admin2', name: 'Second Admin', email: 'admin2@example.com', phone: '01711000009', role: 'admin', days: 300 },
  { key: 'alice', name: 'Alice Rahman', email: 'alice@example.com', phone: '01712345678', role: 'customer', days: 0, login: 1 },
  { key: 'bilal', name: 'Bilal Hossain', email: 'bilal@shop.test', phone: '01812345679', role: 'customer', days: 10, login: 20 },
  { key: 'chaya', name: 'Chaya Akter', email: 'chaya@example.com', phone: '01912345670', role: 'customer', days: 45, login: 40 },
  { key: 'dipu', name: 'Dipu Seller', email: 'dipu@example.com', phone: '01612345671', role: 'seller', days: 100 },
  { key: 'emon', name: 'emon karim', email: 'emon@example.com', phone: '01512345672', role: 'customer', days: 5, login: 3, blocked: true },
] as const;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([User.init(), AdminAuditLog.init(), Order.init(), RefreshToken.init()]);
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await Promise.all([User.deleteMany({}), AdminAuditLog.deleteMany({}), Order.deleteMany({}), RefreshToken.deleteMany({})]);
  for (const p of PEOPLE) {
    const user = await User.create({
      name: p.name,
      email: p.email,
      phone: p.phone,
      password: PASSWORD,
      role: p.role,
      isEmailVerified: true,
      ...(p.role === 'seller' && { seller: { shopName: 'Dipu Gadgets', slug: 'dipu-gadgets', status: 'approved', businessType: 'individual', appliedAt: new Date() } }),
      ...('blocked' in p && { isActive: false }),
    });
    const at = new Date(Date.now() - p.days * DAY - 60_000);
    await User.collection.updateOne(
      { _id: user._id },
      { $set: { createdAt: at, lastLoginAt: 'login' in p ? new Date(Date.now() - p.login * DAY) : null } },
    );
    ids[p.key] = String(user._id);
  }
  adminToken = await signIn('admin@example.com');
});

// ---------- Helpers ----------

const signIn = async (email: string) => {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.accessToken as string;
};

const admin = (method: 'get' | 'patch', path: string, token = adminToken) =>
  request(app)[method](`/api/v1/admin/users${path}`).set('Authorization', `Bearer ${token}`);

const list = async (query = '') => {
  const res = await admin('get', query);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body as { users: AdminUser[]; total: number; page: number; pages: number };
};
const names = async (query = '') => (await list(query)).users.map((u) => u.name);

// ---------- The list ----------

describe('the user list', () => {
  it('shows every account, newest first, without secrets', async () => {
    const page = await list();
    assert.equal(page.total, PEOPLE.length);
    assert.equal(page.users[0].name, 'Alice Rahman');
    const user = page.users.find((u) => u.name === 'Dipu Seller')!;
    assert.deepEqual(Object.keys(user).sort(), ['avatar', 'createdAt', 'email', 'id', 'isEmailVerified', 'lastLoginAt', 'name', 'phone', 'role', 'shopName', 'status'].sort());
    assert.equal(user.shopName, 'Dipu Gadgets');
    assert.equal(page.users.find((u) => u.name === 'emon karim')!.status, 'blocked');
    assert.doesNotMatch(JSON.stringify(page), /password|Secret123|token/i);
  });

  it('finds by name, email, phone and id', async () => {
    assert.deepEqual(await names('?search=rahman'), ['Alice Rahman']);
    assert.deepEqual(await names('?search=bilal@shop'), ['Bilal Hossain']);
    assert.deepEqual(await names('?search=01912345670'), ['Chaya Akter']);
    // Phone numbers are encrypted: found by the whole number, written any way (docs/DATA_ENCRYPTION_MIGRATION.md).
    assert.deepEqual(await names('?search=0191 234 5670'), ['Chaya Akter']);
    assert.deepEqual(await names('?search=%2B880 1912-345670'), ['Chaya Akter']);
    assert.deepEqual(await names('?search=0191 234'), []);
    assert.deepEqual(await names(`?search=${ids.dipu}`), ['Dipu Seller']);
    assert.deepEqual(await names(`?search=%23${ids.dipu.slice(-8).toUpperCase()}`), ['Dipu Seller']);
    // Regex characters are text.
    assert.deepEqual(await names('?search=.*'), []);
    assert.deepEqual(await names('?search=%5B'), []);
  });

  it('filters by status, role, sign-up date and last sign-in, together', async () => {
    assert.deepEqual(await names('?status=blocked'), ['emon karim']);
    assert.equal((await list('?status=active')).total, PEOPLE.length - 1);
    assert.deepEqual((await names('?role=admin')).sort(), ['Second Admin', 'Store Admin']);
    assert.deepEqual(await names('?registered=today'), ['Alice Rahman']);
    assert.deepEqual(await names('?registered=7d'), ['Alice Rahman', 'emon karim']);
    assert.deepEqual(await names('?registered=30d&role=customer&status=active'), ['Alice Rahman', 'Bilal Hossain']);
    assert.deepEqual((await names('?registered=90d')).length, 4);
    const from = new Date(Date.now() - 50 * DAY).toISOString().slice(0, 10);
    const to = new Date(Date.now() - 40 * DAY).toISOString().slice(0, 10);
    assert.deepEqual(await names(`?registered=custom&from=${from}&to=${to}`), ['Chaya Akter']);
    assert.deepEqual(await names('?lastLogin=recent'), ['Alice Rahman', 'emon karim', 'Store Admin']);
    assert.deepEqual(await names('?lastLogin=inactive7'), ['Bilal Hossain', 'Chaya Akter']);
    assert.deepEqual(await names('?lastLogin=inactive30'), ['Chaya Akter']);
    // The admin signed in for this test.
    assert.deepEqual((await names('?lastLogin=never')).sort(), ['Dipu Seller', 'Second Admin']);
    assert.deepEqual(await names('?lastLogin=recent&status=active&search=alice'), ['Alice Rahman']);
  });

  it('sorts by name, sign-up, last sign-in and id, both ways', async () => {
    const all = PEOPLE.map((p) => p.name);
    const byName = [...all].sort((a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' }));
    assert.deepEqual(await names('?sortBy=name&sortOrder=asc&limit=10'), byName);
    assert.deepEqual(await names('?sortBy=name&sortOrder=desc&limit=10'), [...byName].reverse());
    const byAge = [...PEOPLE].sort((a, b) => a.days - b.days).map((p) => p.name);
    assert.deepEqual(await names('?sortBy=createdAt&sortOrder=desc&limit=10'), byAge);
    assert.deepEqual(await names('?sortBy=createdAt&sortOrder=asc&limit=10'), [...byAge].reverse());
    const logins = await names('?sortBy=lastLoginAt&sortOrder=desc&limit=10');
    assert.deepEqual(logins.slice(0, 5), ['Store Admin', 'Alice Rahman', 'emon karim', 'Bilal Hossain', 'Chaya Akter']);
    assert.deepEqual((await names('?sortBy=lastLoginAt&sortOrder=asc&limit=10')).slice(-2), ['Alice Rahman', 'Store Admin']);
    const byId = PEOPLE.map((p) => p.name);
    assert.deepEqual(await names('?sortBy=id&sortOrder=asc&limit=10'), byId);
    assert.deepEqual(await names('?sortBy=id&sortOrder=desc&limit=10'), [...byId].reverse());
  });

  it('pages: 10, 20, 50 or 100 at a time, with search, filters and sorting together', async () => {
    for (let i = 0; i < 25; i++) {
      await User.create({ name: `Bulk Customer ${String(i).padStart(2, '0')}`, email: `bulk${i}@example.com`, phone: '01700000000', password: PASSWORD, role: 'customer' });
    }
    const first = await list('?search=bulk&role=customer&sortBy=name&sortOrder=asc&limit=10');
    assert.deepEqual([first.total, first.pages, first.page, first.users.length], [25, 3, 1, 10]);
    assert.equal(first.users[0].name, 'Bulk Customer 00');
    const third = await list('?search=bulk&role=customer&sortBy=name&sortOrder=asc&limit=10&page=3');
    assert.deepEqual(third.users.map((u) => u.name), ['Bulk Customer 20', 'Bulk Customer 21', 'Bulk Customer 22', 'Bulk Customer 23', 'Bulk Customer 24']);
    assert.equal((await list('?limit=100')).users.length, PEOPLE.length + 25);
    for (const bad of ['?limit=15', '?limit=1000', '?page=0', '?sortBy=password', '?status=deleted', '?role=superadmin', '?registered=custom&from=2026-02-01&to=2026-01-01']) {
      assert.equal((await admin('get', bad)).status, 400, bad);
    }
    // Operators can't be smuggled in: the query string only has text.
    assert.equal((await list('?search[$ne]=x')).total, PEOPLE.length + 25);
  });

  it('statistics come from the database', async () => {
    const { stats } = (await admin('get', '/stats').expect(200)).body;
    assert.deepEqual(stats, { total: 7, active: 6, blocked: 1, newLast30Days: 3, byRole: { customer: 4, seller: 1, admin: 2 } });
  });
});

// ---------- One account ----------

describe('user details', () => {
  it('shows the account and what it did', async () => {
    await Order.collection.insertMany([
      { orderNumber: 'SS-1', user: new mongoose.Types.ObjectId(ids.alice), status: 'delivered', total: 1200, createdAt: new Date() },
      { orderNumber: 'SS-2', user: new mongoose.Types.ObjectId(ids.alice), status: 'cancelled', total: 500, createdAt: new Date() },
    ]);
    await signIn('alice@example.com');
    const { user } = (await admin('get', `/${ids.alice}`).expect(200)).body;
    assert.equal(user.email, 'alice@example.com');
    assert.equal(user.status, 'active');
    assert.equal(user.isEmailVerified, true);
    assert.deepEqual([user.activity.orders, user.activity.spent, user.activity.reviews, user.activity.activeSessions], [2, 1200, 0, 1]);
    assert.deepEqual(user.activity.recentOrders.map((o: { orderNumber: string }) => o.orderNumber).sort(), ['SS-1', 'SS-2']);
    assert.equal(user.canChangeStatus, true);
    assert.ok(new Date(user.lastLoginAt).getTime() > Date.now() - 60_000, 'signing in records the last sign-in');
    assert.doesNotMatch(JSON.stringify(user), /password|tokenHash/i);
    assert.equal((await admin('get', `/${ids.admin}`)).body.user.canChangeStatus, false);
    assert.equal((await admin('get', `/${'f'.repeat(24)}`)).status, 404);
    assert.equal((await admin('get', '/not-an-id')).status, 404);
  });
});

// ---------- Blocking ----------

describe('blocking and unblocking', () => {
  it('a blocked account is signed out everywhere and can’t sign in or use the API', async () => {
    const token = await signIn('alice@example.com');
    await request(app).get('/api/v1/users/profile').set('Authorization', `Bearer ${token}`).expect(200);

    const res = await admin('patch', `/${ids.alice}/block`).send({ reason: '  Fake orders \n again ' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.user.status, 'blocked');
    assert.equal(res.body.user.block.reason, 'Fake orders again');
    assert.equal(res.body.user.block.by.name, 'Store Admin');
    assert.equal(res.body.user.activity.activeSessions, 0);
    assert.equal(res.body.stats.blocked, 2);

    const used = await request(app).get('/api/v1/users/profile').set('Authorization', `Bearer ${token}`);
    assert.deepEqual([used.status, used.body.code], [401, 'ACCOUNT_DISABLED']);
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'alice@example.com', password: PASSWORD });
    assert.deepEqual([login.status, login.body.code], [403, 'ACCOUNT_DISABLED']);
    assert.match(login.body.message, /blocked/);
    assert.equal(await RefreshToken.countDocuments({ user: ids.alice, revokedAt: null }), 0);

    const [entry] = await AdminAuditLog.find({ target: ids.alice }).lean();
    assert.deepEqual([String(entry.admin), entry.action, entry.reason, entry.sessionsEnded], [ids.admin, 'block', 'Fake orders again', 1]);
    assert.ok(entry.createdAt);
    // Again: nothing to change, nothing logged.
    assert.equal((await admin('patch', `/${ids.alice}/block`).send({})).status, 409);
    assert.equal(await AdminAuditLog.countDocuments(), 1);
  });

  it('an unblocked account signs in again, with no old session back', async () => {
    await admin('patch', `/${ids.alice}/block`).send({}).expect(200);
    const res = await admin('patch', `/${ids.alice}/unblock`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.user.status, 'active');
    assert.equal(res.body.user.block, null);
    assert.equal(res.body.user.activity.activeSessions, 0);
    assert.equal(res.body.stats.blocked, 1);
    await signIn('alice@example.com');
    assert.deepEqual((await AdminAuditLog.find({ target: ids.alice }).sort({ createdAt: 1 }).lean()).map((e) => e.action), ['block', 'unblock']);
    assert.deepEqual(res.body.user.history.map((h: { action: string }) => h.action), ['unblock', 'block']);
    assert.equal((await admin('patch', `/${ids.alice}/unblock`)).status, 409);
  });

  it('admins can’t block themselves or another admin', async () => {
    const self = await admin('patch', `/${ids.admin}/block`).send({});
    assert.deepEqual([self.status, self.body.message], [403, 'You can’t block or unblock your own account.']);
    assert.equal((await admin('patch', `/${ids.admin2}/block`).send({})).status, 403);
    assert.equal((await admin('patch', `/${'f'.repeat(24)}/block`).send({})).status, 404);
    assert.equal((await admin('patch', `/${ids.bilal}/block`).send({ reason: 'x'.repeat(301) })).status, 400);
    assert.equal((await admin('patch', `/${ids.bilal}/block`).send({ isActive: true })).status, 400);
    assert.equal(await AdminAuditLog.countDocuments(), 0);
  });

  it('only admins get in', async () => {
    const customer = await signIn('alice@example.com');
    const seller = await signIn('dipu@example.com');
    for (const token of [customer, seller]) {
      assert.equal((await admin('get', '', token)).status, 403);
      assert.equal((await admin('get', '/stats', token)).status, 403);
      assert.equal((await admin('get', `/${ids.bilal}`, token)).status, 403);
      assert.equal((await admin('patch', `/${ids.bilal}/block`, token).send({})).status, 403);
    }
    assert.equal((await request(app).get('/api/v1/admin/users')).status, 401);
    assert.equal((await User.findById(ids.bilal).lean())?.isActive, true);
  });

  it('accounts from before sign-ins were recorded get theirs from stored sessions', async () => {
    await User.collection.updateMany({ _id: { $in: [new mongoose.Types.ObjectId(ids.bilal), new mongoose.Types.ObjectId(ids.chaya)] } }, { $unset: { lastLoginAt: 1 } });
    const at = new Date(Date.now() - 3 * DAY);
    await RefreshToken.collection.insertOne({ user: new mongoose.Types.ObjectId(ids.bilal), tokenHash: 'x', family: 'f', sessionStartedAt: at, expiresAt: new Date(), persistent: true });
    assert.equal(await backfillLastLogins(), 1);
    assert.equal((await User.findById(ids.bilal).lean())?.lastLoginAt?.getTime(), at.getTime());
    assert.equal((await User.findById(ids.chaya).lean())?.lastLoginAt, null);
    assert.equal(await backfillLastLogins(), 0);
  });
});
