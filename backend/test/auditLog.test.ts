// Audit log and security events (docs/AUDIT_LOG.md): what is recorded, who can read it, the filters, and
// that nothing secret is ever saved and nothing can be changed.
//
//   npm test
//
// In-memory MongoDB, with the mailer replaced by a stub.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: '100000',
  LOGIN_GUESS_DAILY_LIMIT: '100000',
  PASSWORD_CHANGE_RATE_LIMIT: '100000',
  PROFILE_UPDATE_RATE_LIMIT: '100000',
});
for (const name of ['CLIENT_URL', 'JWT_SECRET', 'OTP_SECRET', 'AUDIT_LOG_RETENTION_DAYS', 'AUDIT_UNUSUAL_IP_THRESHOLD', 'LOGIN_MAX_ATTEMPTS']) {
  delete process.env[name];
}

mock.module(new URL('../src/config/mailer.ts', import.meta.url).href, {
  namedExports: { sendMail: async () => {}, isMailConfigured: () => true, verifyMailer: async () => true },
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: AuditLog } = await import('../src/models/AuditLog.ts');
const { default: RefreshToken } = await import('../src/models/RefreshToken.ts');
const { default: UserDevice } = await import('../src/models/UserDevice.ts');
const audit = await import('../src/services/auditLog.ts');

const PASSWORD = 'Secret123';
const NEW_PASSWORD = 'Changed456';

let mongod: MongoMemoryServer;
const ids: Record<string, mongoose.Types.ObjectId> = {};

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([User, AuditLog, RefreshToken, UserDevice].map((m) => (m as mongoose.Model<unknown>).init()));
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  audit.resetAuditThrottle();
  for (const name of ['AUDIT_LOG_RETENTION_DAYS', 'AUDIT_UNUSUAL_IP_THRESHOLD']) delete process.env[name];
  await Promise.all([User, RefreshToken, UserDevice].map((m) => (m as mongoose.Model<unknown>).deleteMany({})));
  // The model refuses deletes: tests clear the collection directly.
  await AuditLog.collection.deleteMany({});
  const make = async (key: string, extra: Record<string, unknown>) => {
    ids[key] = (await User.create({ password: PASSWORD, isEmailVerified: true, ...extra }))._id;
  };
  await make('alice', { name: 'Alice Rahman', email: 'alice@example.com', phone: '01712345678' });
  await make('bilal', { name: 'Bilal Hossain', email: 'bilal@example.com' });
  await make('admin', { name: 'Store Admin', email: 'admin@example.com', role: 'admin' });
});

// ---------- Helpers ----------

type Doc = { action: string; category: string; status: string; userId?: mongoose.Types.ObjectId | null; metadata?: Record<string, unknown> } & Record<string, unknown>;

/** Most records are written without the request waiting: wait until they are there. */
const recorded = async (filter: Record<string, unknown>, count = 1): Promise<Doc[]> => {
  for (let i = 0; i < 100; i++) {
    const docs = (await AuditLog.find(filter).sort({ createdAt: 1 }).lean()) as unknown as Doc[];
    if (docs.length >= count) return docs;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.fail(`No audit record for ${JSON.stringify(filter)}`);
};

const settle = () => new Promise((r) => setTimeout(r, 150));

const signIn = async (email: string, agent = request.agent(app)) => {
  const res = await agent.post('/api/v1/auth/login').send({ email, password: PASSWORD });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { token: res.body.data.accessToken as string, agent };
};
const as = (token: string) => ({
  get: (path: string) => request(app).get(`/api/v1${path}`).set('Authorization', `Bearer ${token}`),
  put: (path: string, body: object = {}) => request(app).put(`/api/v1${path}`).set('Authorization', `Bearer ${token}`).send(body),
});

const at = (iso: string, extra: Record<string, unknown> = {}) => ({
  action: 'auth.login',
  category: 'authentication',
  status: 'SUCCESS',
  severity: 'info',
  description: 'Signed in',
  userId: ids.alice,
  userName: 'Alice Rahman',
  userEmail: 'alice@example.com',
  ipAddress: '203.0.113.7',
  userAgent: '',
  resourceType: '',
  resourceId: '',
  metadata: {},
  createdAt: new Date(iso),
  ...extra,
});

// ---------- What is recorded ----------

describe('authentication events', () => {
  it('records a successful sign-in with who, where and how', async () => {
    await request(app).post('/api/v1/auth/login').set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0) Chrome/131.0').send({ email: 'alice@example.com', password: PASSWORD }).expect(200);
    const [log] = await recorded({ action: 'auth.login' });
    assert.equal(String(log.userId), String(ids.alice));
    assert.equal(log.userEmail, 'alice@example.com');
    assert.equal(log.category, 'authentication');
    assert.equal(log.status, 'SUCCESS');
    assert.ok(log.ipAddress, 'IP address recorded');
    assert.match(String(log.userAgent), /Chrome/);
    assert.equal(log.metadata?.method, 'password');
  });

  it('records a wrong password as a failed event, shown among the security events', async () => {
    await request(app).post('/api/v1/auth/login').send({ email: 'alice@example.com', password: 'Wrong999' }).expect(401);
    const [log] = await recorded({ action: 'auth.login_failed' });
    assert.equal(log.status, 'FAILED');
    assert.equal(String(log.userId), String(ids.alice));
    assert.equal(log.metadata?.reason, 'wrong_password');

    const { token } = await signIn('admin@example.com');
    const res = await as(token).get('/audit-logs/security-events').expect(200);
    assert.ok(res.body.logs.some((l: { action: string }) => l.action === 'auth.login_failed'));
  });

  it('keeps an unknown email masked, with no user', async () => {
    await request(app).post('/api/v1/auth/login').send({ email: 'nobody@example.com', password: 'Wrong999' }).expect(401);
    const [log] = await recorded({ action: 'auth.login_failed' });
    assert.equal(log.userId, null);
    assert.equal(log.userEmail, '');
    assert.equal(log.metadata?.attemptedEmail, 'no***@example.com');
  });

  it('records repeated wrong passwords and the pause as security events', async () => {
    for (let i = 0; i < 5; i++) await request(app).post('/api/v1/auth/login').send({ email: 'bilal@example.com', password: 'Wrong999' });
    const [multiple] = await recorded({ action: 'auth.multiple_failed_logins' });
    assert.equal(multiple.category, 'security');
    assert.equal(multiple.status, 'WARNING');
    const [locked] = await recorded({ action: 'auth.account_locked' });
    assert.equal(locked.severity, 'high');
    await recorded({ action: 'auth.login_failed' }, 5);
  });

  it('records signing out, with the user taken from the stored session', async () => {
    const { agent } = await signIn('alice@example.com');
    await agent.post('/api/v1/auth/logout').set('X-Requested-With', 'XMLHttpRequest').expect(200);
    const [log] = await recorded({ action: 'auth.logout' });
    assert.equal(String(log.userId), String(ids.alice));
    assert.equal(log.resourceType, 'session');
  });

  it('records a password change, and a refused one', async () => {
    const { token } = await signIn('alice@example.com');
    await as(token).put('/users/change-password', { currentPassword: 'Wrong999', newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }).expect(400);
    await as(token).put('/users/change-password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }).expect(200);
    const logs = await recorded({ action: 'auth.password_changed' }, 2);
    assert.deepEqual(logs.map((l) => l.status).sort(), ['FAILED', 'SUCCESS']);
  });

  it('flags a sign-in from a new device', async () => {
    await signIn('alice@example.com');
    const [log] = await recorded({ action: 'security.new_device_login' });
    assert.equal(log.status, 'WARNING');
  });
});

describe('account events', () => {
  it('records a profile update with the field names only', async () => {
    const { token } = await signIn('alice@example.com');
    await as(token).put('/users/profile', { name: 'Alice R. Khan', email: 'alice@example.com', phone: '01812345678' }).expect(200);
    const [profile] = await recorded({ action: 'user.profile_updated' });
    assert.deepEqual(String(profile.metadata?.fields).split(', ').sort(), ['name', 'phone']);
    assert.ok(!JSON.stringify(profile).includes('01812345678'), 'no phone number stored');
    await recorded({ action: 'user.phone_changed' });
  });

  it('records an email change with masked addresses', async () => {
    const { token } = await signIn('alice@example.com');
    await as(token).put('/users/profile', { name: 'Alice Rahman', email: 'alice.new@example.com', phone: '01712345678' }).expect(200);
    const [log] = await recorded({ action: 'user.email_changed' });
    assert.equal(log.metadata?.from, 'al***@example.com');
    assert.equal(log.metadata?.to, 'al***@example.com');
  });

  it('records an admin blocking and unblocking an account', async () => {
    const { token } = await signIn('admin@example.com');
    await request(app).patch(`/api/v1/admin/users/${ids.bilal}/block`).set('Authorization', `Bearer ${token}`).send({ reason: 'Spam' }).expect(200);
    await request(app).patch(`/api/v1/admin/users/${ids.bilal}/unblock`).set('Authorization', `Bearer ${token}`).expect(200);
    const [blocked] = await recorded({ action: 'user.deactivated' });
    assert.equal(String(blocked.userId), String(ids.admin), 'the admin did it');
    assert.equal(blocked.resourceId, String(ids.bilal));
    await recorded({ action: 'user.activated' });
  });
});

describe('security events', () => {
  it('records a forged token, once per minute for the same source', async () => {
    for (let i = 0; i < 3; i++) await request(app).get('/api/v1/users/profile').set('Authorization', 'Bearer not.a.token').expect(401);
    await settle();
    const logs = await recorded({ action: 'security.token_invalid' });
    assert.equal(logs.length, 1, 'throttled');
    assert.equal(logs[0].category, 'security');
    assert.equal(logs[0].metadata?.path, '/api/v1/users/profile');
  });

  it('records a normal user trying an admin page as permission denied', async () => {
    const { token } = await signIn('alice@example.com');
    await as(token).get('/admin/users').expect(403);
    const [log] = await recorded({ action: 'security.permission_denied' });
    assert.equal(String(log.userId), String(ids.alice));
    assert.equal(log.status, 'FAILED');
  });

  it('flags sign-ins from many IP addresses within a day', async () => {
    process.env.AUDIT_UNUSUAL_IP_THRESHOLD = '2';
    await AuditLog.create(at(new Date(Date.now() - 3_600_000).toISOString(), { ipAddress: '198.51.100.20' }));
    await signIn('alice@example.com');
    const [log] = await recorded({ action: 'security.unusual_ip_logins' });
    assert.equal(log.severity, 'high');
  });
});

// ---------- Reading it ----------

describe('who can read the audit log', () => {
  it('lets an admin list records, with the four counts', async () => {
    await AuditLog.create([at('2026-12-01T05:00:00Z'), at('2026-12-02T05:00:00Z', { status: 'FAILED', action: 'auth.login_failed' })]);
    const { token } = await signIn('admin@example.com');
    const res = await as(token).get('/audit-logs?category=authentication&from=2026-12-01&to=2026-12-02').expect(200);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.body.total, 2);
    assert.equal(res.body.stats.successful, 1);
    assert.equal(res.body.stats.failed, 1);
    const one = await as(token).get(`/audit-logs/${res.body.logs[0].id}`).expect(200);
    assert.equal(one.body.log.id, res.body.logs[0].id);
    assert.ok(one.body.log.device);
  });

  it('refuses every admin endpoint to a normal user', async () => {
    const { token } = await signIn('alice@example.com');
    const [log] = await AuditLog.create([at('2026-12-01T05:00:00Z')]);
    for (const path of ['/audit-logs', '/audit-logs/security-events', `/audit-logs/user/${ids.bilal}`, `/audit-logs/${log._id}`]) {
      const res = await as(token).get(path);
      assert.equal(res.status, 403, path);
      assert.equal(res.body.code, 'FORBIDDEN');
    }
    await request(app).get('/api/v1/audit-logs').expect(401);
  });

  it('shows users their own activity and nobody else’s, whatever they send', async () => {
    await AuditLog.create([at('2026-12-01T05:00:00Z', { userId: ids.bilal, userName: 'Bilal Hossain', userEmail: 'bilal@example.com', metadata: { method: 'password' } })]);
    const { token } = await signIn('alice@example.com');
    await recorded({ action: 'auth.login', userId: ids.alice });
    const res = await as(token).get(`/audit-logs/my-activity?userId=${ids.bilal}`).expect(200);
    assert.ok(res.body.activity.length >= 1);
    const text = JSON.stringify(res.body);
    assert.ok(!text.includes('Bilal'), 'no other user');
    assert.ok(!text.includes('metadata') && !text.includes('userAgent'), 'no metadata or raw user agent');
    for (const a of res.body.activity) assert.ok(a.device);
  });

  it('lets an admin read one account’s history', async () => {
    await AuditLog.create([at('2026-12-01T05:00:00Z'), at('2026-12-01T06:00:00Z', { userId: ids.bilal })]);
    const { token } = await signIn('admin@example.com');
    const res = await as(token).get(`/audit-logs/user/${ids.alice}`).expect(200);
    assert.equal(res.body.user.email, 'alice@example.com');
    assert.ok(res.body.logs.every((l: { userId: string }) => l.userId === String(ids.alice)));
  });
});

describe('filters', () => {
  beforeEach(async () => {
    await AuditLog.create([
      at('2026-11-30T05:00:00Z'),
      at('2026-12-01T05:00:00Z', { category: 'user', action: 'user.profile_updated' }),
      at('2026-12-02T05:00:00Z', { category: 'security', action: 'security.permission_denied', status: 'FAILED', ipAddress: '198.51.100.9' }),
      at('2026-12-03T05:00:00Z', { userId: ids.bilal, userName: 'Bilal Hossain', userEmail: 'bilal@example.com' }),
    ]);
  });

  const list = async (query: string) => {
    const { token } = await signIn('admin@example.com');
    await settle();
    await AuditLog.collection.deleteMany({ createdAt: { $gt: new Date('2026-12-10') } });
    return as(token).get(`/audit-logs?${query}`);
  };

  it('narrows by category', async () => {
    const res = await list('category=user');
    assert.deepEqual(res.body.logs.map((l: { action: string }) => l.action), ['user.profile_updated']);
  });

  it('narrows by date range, both days included', async () => {
    const res = await list('from=2026-12-01&to=2026-12-02');
    assert.equal(res.body.total, 2);
  });

  it('pages and sorts', async () => {
    const first = await list('limit=2&page=1&sortOrder=asc');
    assert.equal(first.body.total, 4);
    assert.equal(first.body.pages, 2);
    assert.equal(first.body.logs[0].createdAt, '2026-11-30T05:00:00.000Z');
    const { token } = await signIn('admin@example.com');
    const second = await as(token).get('/audit-logs?limit=2&page=2&sortOrder=asc&to=2026-12-05');
    assert.equal(second.body.logs.length, 2);
    assert.equal(second.body.logs[1].createdAt, '2026-12-03T05:00:00.000Z');
  });

  it('searches names and emails, and filters by status, action and IP', async () => {
    assert.equal((await list('search=bilal')).body.total, 1);
    assert.equal((await list('status=FAILED')).body.total, 1);
    assert.equal((await list('action=security.permission_denied')).body.total, 1);
    assert.equal((await list('ip=198.51.100.9')).body.total, 1);
  });

  it('refuses values that are not on the lists, and operator injection', async () => {
    const { token } = await signIn('admin@example.com');
    for (const query of ['category=everything', 'action=drop', 'ip=not-an-ip', 'from=2026-12-05&to=2026-12-01', 'status=SUCCESS&status=FAILED']) {
      const res = await as(token).get(`/audit-logs?${query}`);
      assert.equal(res.status, 400, query);
    }
    // Operators in the query string never reach the database: refused, or ignored as unknown parameters.
    for (const query of ['status[$ne]=SUCCESS', 'search[$regex]=.*', 'category[$gt]=']) {
      const res = await as(token).get(`/audit-logs?${query}&to=2026-12-05`);
      assert.ok(res.status === 400 || (res.status === 200 && res.body.total === 4), `${query}: ${res.status} ${res.body.total}`);
    }
    // Regex characters in a search are text.
    assert.equal((await as(token).get('/audit-logs?search=.*').expect(200)).body.total, 0);
  });
});

// ---------- Nothing secret, nothing changed ----------

describe('safety', () => {
  it('never stores passwords, tokens, codes or card numbers', async () => {
    const { token, agent } = await signIn('alice@example.com');
    await request(app).post('/api/v1/auth/login').send({ email: 'alice@example.com', password: 'Wrong-Password-1' });
    await as(token).put('/users/change-password', { currentPassword: PASSWORD, newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD }).expect(200);
    await agent.post('/api/v1/auth/logout').set('X-Requested-With', 'XMLHttpRequest');
    await audit.recordAudit(null, {
      action: 'user.profile_updated',
      category: 'user',
      description: 'test',
      metadata: {
        password: 'x',
        newPassword: 'y',
        accessToken: token,
        otp: '123456',
        cardNumber: '4111 1111 1111 1111',
        note: '4111-1111-1111-1111',
        jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc',
        authorization: 'Bearer x',
        nested: { password: 'z' },
        $where: 'sleep(1000)',
        safe: 'kept',
      },
    });
    await settle();
    const all = JSON.stringify(await AuditLog.find().lean());
    for (const secret of [PASSWORD, NEW_PASSWORD, 'Wrong-Password-1', token, '123456', '4111', 'eyJhbGci', 'Bearer', 'sleep(']) {
      assert.ok(!all.includes(secret), `stored: ${secret}`);
    }
    assert.ok(all.includes('"safe":"kept"'));
  });

  it('refuses to change or delete a record through the model', async () => {
    const [log] = await AuditLog.create([at('2026-12-01T05:00:00Z')]);
    await assert.rejects(AuditLog.updateOne({ _id: log._id }, { $set: { status: 'FAILED' } }), /cannot be changed/);
    await assert.rejects(AuditLog.findOneAndUpdate({ _id: log._id }, { $set: { description: 'x' } }), /cannot be changed/);
    await assert.rejects(AuditLog.deleteOne({ _id: log._id }), /cannot be changed/);
    await assert.rejects(AuditLog.deleteMany({}), /cannot be changed/);
    await assert.rejects(log.deleteOne(), /cannot be changed/);
    log.set('description', 'changed');
    await assert.rejects(log.save(), /cannot be changed/);
    assert.equal(await AuditLog.countDocuments(), 1);
  });

  it('has no endpoint that writes', async () => {
    const { token } = await signIn('admin@example.com');
    const [log] = await AuditLog.create([at('2026-12-01T05:00:00Z')]);
    for (const [method, path] of [['post', '/api/v1/audit-logs'], ['patch', `/api/v1/audit-logs/${log._id}`], ['delete', `/api/v1/audit-logs/${log._id}`], ['put', `/api/v1/audit-logs/${log._id}`]] as const) {
      const res = await request(app)[method](path).set('Authorization', `Bearer ${token}`).send({ status: 'SUCCESS' });
      assert.equal(res.status, 404, `${method} ${path}`);
    }
  });

  it('uses the server’s IP, not a forwarded header, without a trusted proxy', async () => {
    await request(app).post('/api/v1/auth/login').set('X-Forwarded-For', '1.2.3.4').send({ email: 'alice@example.com', password: PASSWORD }).expect(200);
    const [log] = await recorded({ action: 'auth.login' });
    assert.notEqual(log.ipAddress, '1.2.3.4');
  });

  it('keeps records forever unless a retention period is set', async () => {
    await AuditLog.create([at('2020-01-01T00:00:00Z'), at(new Date().toISOString())]);
    assert.equal(await audit.pruneAuditLogs(), 0);
    process.env.AUDIT_LOG_RETENTION_DAYS = '365';
    assert.equal(await audit.pruneAuditLogs(), 1);
    assert.equal(await AuditLog.countDocuments(), 1);
  });

  it('blanks the name and email when an account is deleted', async () => {
    await AuditLog.create([at('2026-12-01T05:00:00Z'), at('2026-12-01T06:00:00Z', { userId: ids.bilal, userName: 'Bilal Hossain', userEmail: 'bilal@example.com' })]);
    await audit.redactAuditUser(ids.alice);
    const alice = (await AuditLog.findOne({ userId: ids.alice }).lean()) as unknown as Doc;
    assert.equal(alice.userName, 'Deleted user');
    assert.equal(alice.userEmail, '');
    const bilal = (await AuditLog.findOne({ userId: ids.bilal }).lean()) as unknown as Doc;
    assert.equal(bilal.userEmail, 'bilal@example.com');
  });

  it('never fails the request when the log can’t be written', async () => {
    const original = AuditLog.create.bind(AuditLog);
    const errors = mock.method(console, 'error', () => {});
    (AuditLog as unknown as { create: unknown }).create = async () => {
      throw new Error('database down');
    };
    try {
      await request(app).post('/api/v1/auth/login').send({ email: 'alice@example.com', password: PASSWORD }).expect(200);
      await audit.recordAudit(null, { action: 'user.deleted', category: 'user', description: 'x' }, { critical: true });
    } finally {
      (AuditLog as unknown as { create: unknown }).create = original;
      errors.mock.restore();
    }
  });
});
