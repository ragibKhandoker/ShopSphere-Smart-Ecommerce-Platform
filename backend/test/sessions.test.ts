// Active sessions: the list, signing one out, and signing out everywhere else.
// Rotation, reuse detection, logout and logout-all are in auth.test.ts; devices in devices.test.ts.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
process.env.REFRESH_REUSE_GRACE_SECONDS = '10';
for (const name of ['LOGIN_RATE_LIMIT', 'REFRESH_RATE_LIMIT', 'DEVICE_RATE_LIMIT', 'TWO_FACTOR_VERIFY_RATE_LIMIT']) process.env[name] = '100000';
for (const name of ['CLIENT_URL', 'JWT_SECRET', 'IP_LOCATION_URL']) delete process.env[name];

const outbox: { text: string }[] = [];
mock.module(new URL('../src/config/mailer.ts', import.meta.url).href, {
  namedExports: { sendMail: async (mail: { text: string }) => void outbox.push(mail), isMailConfigured: () => true, verifyMailer: async () => true },
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: RefreshToken } = await import('../src/models/RefreshToken.ts');
const { default: UserDevice } = await import('../src/models/UserDevice.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { processEmailQueue } = await import('../src/services/emailService.ts');

type Res = request.Response;
const EMAIL = 'shopper@example.com';
const PASSWORD = 'Secret123';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const ANDROID = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36';

/** A browser with its cookies and, in memory, its access token. */
class Browser {
  cookies = new Map<string, string>();
  token = '';
  userAgent: string;
  constructor(userAgent = WINDOWS) {
    this.userAgent = userAgent;
  }
  async call(method: 'get' | 'post' | 'delete', path: string, body?: object): Promise<Res> {
    const req = request(app)[method](`/api/v1/auth${path}`).set('User-Agent', this.userAgent).set('X-Requested-With', 'XMLHttpRequest');
    if (this.cookies.size) req.set('Cookie', [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '));
    if (this.token) req.set('Authorization', `Bearer ${this.token}`);
    const res = await (body ? req.send(body) : req);
    for (const line of (res.headers['set-cookie'] as unknown as string[] | undefined) ?? []) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(line)!;
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
    return res;
  }
  async signIn(email = EMAIL) {
    const res = await this.call('post', '/login', { email, password: PASSWORD });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    this.token = res.body.data.accessToken;
    return this;
  }
  async refresh() {
    const res = await this.call('post', '/refresh');
    if (res.status === 200) this.token = res.body.data.accessToken;
    return res.status;
  }
  async sessions() {
    const res = await this.call('get', '/sessions');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.data.sessions as Record<string, any>[];
  }
  me = async () => (await this.call('get', '/me')).status;
}

const createUser = (email = EMAIL, extra = {}) => User.create({ name: 'Test Shopper', email, password: PASSWORD, isEmailVerified: true, ...extra });
/** The session started this much earlier. */
const age = (ms: number) => RefreshToken.collection.updateMany({}, [{ $set: { sessionStartedAt: { $subtract: ['$sessionStartedAt', ms] } } }]);

let mongo: MongoMemoryServer;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([User, RefreshToken, UserDevice, EmailJob].map((m) => (m as mongoose.Model<unknown>).init()));
});
const idle = async () => {
  await new Promise((r) => setTimeout(r, 100));
  await processEmailQueue();
};
after(async () => {
  await idle();
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  await idle();
  await Promise.all([User, RefreshToken, UserDevice, EmailJob].map((m) => (m as mongoose.Model<unknown>).deleteMany({})));
  outbox.length = 0;
});

describe('the list', () => {
  it('shows every sign-in, and which one is this', async () => {
    await createUser();
    const pc = await new Browser().signIn();
    const phone = await new Browser(ANDROID).signIn();
    for (const [me, other] of [[pc, 'Android'], [phone, 'Windows']] as const) {
      const list = await me.sessions();
      assert.equal(list.length, 2);
      assert.equal(list.filter((s) => s.current).length, 1);
      assert.equal(list.find((s) => !s.current)!.device.os, other);
    }
    const android = (await pc.sessions()).find((s) => !s.current)!;
    assert.deepEqual([android.device, android.browserVersion], [{ browser: 'Chrome', os: 'Android', type: 'mobile' }, '141']);
  });

  it('says so when the browser doesn’t tell what it is', async () => {
    await createUser();
    const [session] = await (await new Browser('').signIn()).sessions();
    assert.deepEqual(session.device, { browser: 'Unknown browser', os: 'Unknown system', type: 'desktop' });
    assert.equal(session.browserVersion, '');
  });

  it('has the location of the device, as long as the IP address is the same', async () => {
    await createUser();
    const pc = await new Browser().signIn();
    await idle();
    await UserDevice.updateMany({}, { location: 'Dhaka, Bangladesh' });
    assert.equal((await pc.sessions())[0].location, 'Dhaka, Bangladesh');
    await UserDevice.updateMany({}, { ip: '203.0.113.9' });
    assert.equal((await pc.sessions())[0].location, '');
  });

  it('never carries a token or its hash', async () => {
    await createUser();
    const pc = await new Browser().signIn();
    const text = JSON.stringify(await pc.sessions());
    const { tokenHash } = (await RefreshToken.findOne().lean())!;
    for (const secret of [tokenHash, pc.token, ...pc.cookies.values()]) assert.ok(!text.includes(secret));
    assert.equal(await RefreshToken.countDocuments({ tokenHash: pc.cookies.get('ss_refresh') }), 0, 'only the hash is stored');
  });

  it('leaves out expired and signed-out sessions, and old rows delete themselves', async () => {
    await createUser();
    const pc = await new Browser().signIn();
    const [a, b] = [await new Browser(ANDROID).signIn(), await new Browser(ANDROID).signIn()];
    const id = (await a.sessions()).find((s) => s.current)!.id;
    await RefreshToken.updateMany({ family: id }, { expiresAt: new Date(Date.now() - 1000) });
    await b.call('post', '/logout');
    assert.equal((await pc.sessions()).length, 1);
    assert.equal(await a.refresh(), 401);
    const indexes = await RefreshToken.collection.indexes();
    assert.equal(indexes.find((i) => i.key.expiresAt)?.expireAfterSeconds, 0);
  });

  it('stays one session, with the same id and start, through refreshes', async () => {
    await createUser();
    const pc = await new Browser().signIn();
    const [first] = await pc.sessions();
    for (let i = 0; i < 3; i++) assert.equal(await pc.refresh(), 200);
    const list = await pc.sessions();
    assert.equal(list.length, 1);
    assert.deepEqual([list[0].id, list[0].signedInAt], [first.id, first.signedInAt]);
    assert.ok(list[0].lastActiveAt > first.lastActiveAt);
  });

  it('shows no session before the code of two-step sign-in', async () => {
    await createUser(EMAIL, { twoFactorEnabled: true, twoFactorMethod: 'email' });
    const pc = new Browser();
    const res = await pc.call('post', '/login', { email: EMAIL, password: PASSWORD });
    assert.equal(res.status, 202);
    assert.equal(await RefreshToken.countDocuments(), 0);
    const code = /code is: (\d{6})/.exec(outbox[0].text)![1];
    const done = await pc.call('post', '/two-factor/verify', { challengeToken: res.body.data.challenge.challengeToken, code });
    pc.token = done.body.data.accessToken;
    assert.equal((await pc.sessions()).length, 1);
  });
});

describe('signing in again in the same browser', () => {
  it('ends the session it replaces, and no other', async () => {
    await createUser();
    const phone = await new Browser(ANDROID).signIn();
    const pc = await new Browser().signIn();
    const oldToken = pc.token;
    await age(120_000);
    // Closed without "Keep me signed in": the refresh cookie is gone, the device cookie isn't.
    pc.cookies.delete('ss_refresh');
    pc.token = '';
    await pc.signIn();
    assert.equal((await pc.sessions()).length, 2);
    assert.equal(await phone.me(), 200);
    pc.token = oldToken;
    assert.equal(await pc.me(), 401);
    assert.equal(await RefreshToken.countDocuments({ revokedReason: 'replaced' }), 1);
  });

  it('several at the same moment don’t end each other', async () => {
    await createUser();
    const pc = await new Browser().signIn();
    const tabs = [1, 2, 3].map(() => Object.assign(new Browser(), { cookies: new Map(pc.cookies) }));
    await Promise.all(tabs.map((t) => t.signIn()));
    for (const t of tabs) assert.equal(await t.refresh(), 200);
  });
});

describe('signing one session out', () => {
  it('stops its access and refresh tokens at once', async () => {
    await createUser();
    const pc = await new Browser().signIn();
    const phone = await new Browser(ANDROID).signIn();
    const { id } = (await pc.sessions()).find((s) => !s.current)!;
    assert.deepEqual((await pc.call('delete', `/sessions/${id}`)).body.data, { current: false });
    assert.equal(await phone.me(), 401);
    for (let i = 0; i < 2; i++) {
      const res = await Object.assign(new Browser(ANDROID), { cookies: new Map(phone.cookies) }).call('post', '/refresh');
      assert.equal(res.status, 401);
      assert.equal(res.body.code, 'SESSION_REVOKED');
      assert.ok(!res.body.data);
    }
    assert.equal((await pc.sessions()).length, 1);
    assert.equal(await pc.refresh(), 200);
  });

  it('twice at the same moment: one does it, the other finds nothing', async () => {
    await createUser();
    const pc = await new Browser().signIn();
    await new Browser(ANDROID).signIn();
    const { id } = (await pc.sessions()).find((s) => !s.current)!;
    const replies = await Promise.all([pc.call('delete', `/sessions/${id}`), pc.call('delete', `/sessions/${id}`)]);
    assert.deepEqual(replies.map((r) => r.status).sort(), [200, 404]);
  });

  it('while it is being refreshed leaves nothing usable', async () => {
    await createUser();
    const pc = await new Browser().signIn();
    for (let i = 0; i < 5; i++) {
      const phone = await new Browser(ANDROID).signIn();
      const { id } = (await phone.sessions()).find((s) => s.current)!;
      await Promise.all([phone.refresh(), pc.call('delete', `/sessions/${id}`)]);
      assert.equal(await phone.me(), 401);
      assert.equal(await phone.refresh(), 401);
    }
    assert.equal((await pc.sessions()).length, 1);
  });

  it('only your own', async () => {
    await createUser();
    await createUser('other@example.com');
    const pc = await new Browser().signIn();
    const stranger = await new Browser().signIn('other@example.com');
    const [{ id }] = await pc.sessions();
    const res = await stranger.call('delete', `/sessions/${id}`);
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, (await stranger.call('delete', `/sessions/${crypto.randomUUID()}`)).body);
    assert.equal(await pc.me(), 200);
  });
});

describe('signing out everywhere else', () => {
  it('ends all the others and keeps this one', async () => {
    await createUser();
    await createUser('other@example.com');
    const pc = await new Browser().signIn();
    const others = [await new Browser(ANDROID).signIn(), await new Browser().signIn()];
    const stranger = await new Browser().signIn('other@example.com');
    const res = await pc.call('post', '/sessions/revoke-others');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { success: true, message: 'Signed out on 2 other devices', data: { sessionsRevoked: 2 } });
    assert.equal(res.headers['set-cookie'], undefined, 'this browser’s cookie is left alone');
    for (const o of others) {
      assert.equal(await o.me(), 401);
      assert.equal(await o.refresh(), 401);
    }
    assert.equal(await pc.me(), 200);
    assert.equal(await pc.refresh(), 200);
    assert.deepEqual((await pc.sessions()).map((s) => s.current), [true]);
    assert.equal(await stranger.me(), 200);
    // The devices stay recognised: signing in again is no news.
    assert.equal(await UserDevice.countDocuments({ revokedAt: { $ne: null } }), 0);
    assert.equal((await pc.call('post', '/sessions/revoke-others')).body.data.sessionsRevoked, 0);
  });

  it('keeps the caller’s session whatever the request says', async () => {
    await createUser();
    const pc = await new Browser().signIn();
    const phone = await new Browser(ANDROID).signIn();
    const { id } = (await pc.sessions()).find((s) => !s.current)!;
    await pc.call('post', '/sessions/revoke-others', { sessionId: id, keep: id });
    assert.deepEqual([await pc.me(), await phone.me()], [200, 401]);
  });

  it('clicked several times, and while the others refresh', async () => {
    await createUser();
    const pc = await new Browser().signIn();
    const others = await Promise.all([1, 2, 3].map(() => new Browser(ANDROID).signIn()));
    const replies = await Promise.all([
      ...[1, 2, 3].map(() => pc.call('post', '/sessions/revoke-others')),
      ...others.map((o) => o.refresh()),
    ]);
    assert.ok(replies.slice(0, 3).every((r) => (r as Res).status === 200));
    for (const o of others) assert.equal(await o.refresh(), 401);
    assert.equal(await pc.refresh(), 200);
    assert.equal((await pc.sessions()).length, 1);
  });

  it('needs a live session', async () => {
    await createUser();
    assert.equal((await new Browser().call('post', '/sessions/revoke-others')).status, 401);
    const pc = await new Browser().signIn();
    const phone = await new Browser(ANDROID).signIn();
    await pc.call('post', '/sessions/revoke-others');
    // A signed-out device can't hit back.
    assert.equal((await phone.call('post', '/sessions/revoke-others')).status, 401);
    assert.equal(await pc.me(), 200);
  });
});
