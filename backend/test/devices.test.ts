// Recognised devices: the email about a sign-in from a new one, and the devices list.
//
// Runs against an in-memory MongoDB, with the mailer, Google and the IP location service replaced by stubs.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import { OAuth2Client } from 'google-auth-library';
import { MongoMemoryServer } from 'mongodb-memory-server';
import mongoose from 'mongoose';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
process.env.GOOGLE_CLIENT_ID = 'test-client';
process.env.CLIENT_URL = 'https://shop.example.com';
// X-Forwarded-For stands in for visitors on different networks.
process.env.TRUST_PROXY = '1';
for (const name of ['LOGIN_RATE_LIMIT', 'LOGIN_GUESS_DAILY_LIMIT', 'REFRESH_RATE_LIMIT', 'DEVICE_RATE_LIMIT', 'REGISTER_RATE_LIMIT', 'OTP_VERIFY_RATE_LIMIT']) {
  process.env[name] = '100000';
}
for (const name of ['JWT_SECRET', 'IP_LOCATION_URL', 'DEVICE_RETENTION_DAYS', 'COOKIE_SAME_SITE', 'COOKIE_SECURE']) delete process.env[name];

interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}
const outbox: Mail[] = [];
let mailFails = false;
mock.module(new URL('../src/config/mailer.ts', import.meta.url).href, {
  namedExports: {
    sendMail: async (mail: Mail) => {
      if (mailFails) throw new Error('mail server down');
      outbox.push(mail);
    },
    isMailConfigured: () => true,
    verifyMailer: async () => true,
  },
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: RefreshToken } = await import('../src/models/RefreshToken.ts');
const { default: UserDevice } = await import('../src/models/UserDevice.ts');
const { default: TwoFactorChallenge } = await import('../src/models/TwoFactorChallenge.ts');
const { default: PendingRegistration } = await import('../src/models/PendingRegistration.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { processEmailQueue } = await import('../src/services/emailService.ts');
const { MAX_DEVICES } = await import('../src/services/deviceService.ts');
const { isPublicIp, locateIp } = await import('../src/services/ipLocation.ts');
const { browserVersion } = await import('../src/utils/userAgent.ts');

// ---------- Helpers ----------

type Res = request.Response;
const EMAIL = 'shopper@example.com';
const OTHER = 'other@example.com';
const PASSWORD = 'Secret123';
const SUBJECT = 'Security Alert: New Device Sign-in Detected';
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

/** A browser: its user agent, its network and the cookies it keeps. */
class Browser {
  cookies = new Map<string, string>();
  token = '';
  userAgent: string;
  ip: string;
  constructor(userAgent = WINDOWS, ip = '203.0.113.1') {
    this.userAgent = userAgent;
    this.ip = ip;
  }
  get device() {
    return this.cookies.get('ss_device');
  }
  async call(method: 'get' | 'post' | 'delete', path: string, body?: object): Promise<Res> {
    const req = request(app)[method](`/api/v1/auth${path}`).set('User-Agent', this.userAgent).set('X-Forwarded-For', this.ip).set('X-Requested-With', 'XMLHttpRequest');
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
  async login(email = EMAIL, password = PASSWORD) {
    const res = await this.call('post', '/login', { email, password });
    if (res.status === 200) this.token = res.body.data.accessToken;
    return res;
  }
  async signIn(email = EMAIL) {
    const res = await this.login(email);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return this;
  }
  async devices() {
    const res = await this.call('get', '/devices');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.data.devices as Record<string, any>[];
  }
  signedIn = async () => (await this.call('get', '/me')).status === 200;
}

const createUser = (email = EMAIL, extra: Record<string, unknown> = {}) =>
  User.create({ name: 'Rahim Ahmed', email, password: PASSWORD, isEmailVerified: true, ...extra });

/** The alerts sent so far. They are queued after the reply. */
const alerts = async () => {
  await new Promise((r) => setTimeout(r, 150));
  await processEmailQueue();
  return outbox.filter((m) => m.subject === SUBJECT);
};

const withEnv = async (name: string, value: string, fn: () => Promise<void>) => {
  const old = process.env[name];
  process.env[name] = value;
  try {
    await fn();
  } finally {
    if (old === undefined) delete process.env[name];
    else process.env[name] = old;
  }
};

let mongo: MongoMemoryServer;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([User, RefreshToken, UserDevice, EmailJob].map((m) => (m as mongoose.Model<unknown>).init()));
});
after(async () => {
  await alerts();
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  await alerts();
  mailFails = false;
  await Promise.all(
    [User, RefreshToken, UserDevice, EmailJob, TwoFactorChallenge, PendingRegistration].map((m) => (m as mongoose.Model<unknown>).deleteMany({})),
  );
  outbox.length = 0;
});

// ---------- Recognising ----------

describe('a sign-in from a new device', () => {
  it('on a computer: saves the device and emails the owner', async () => {
    const user = await createUser();
    const b = await new Browser().signIn();
    const rows = await UserDevice.find().lean();
    assert.equal(rows.length, 1);
    assert.equal(String(rows[0].user), String(user._id));
    assert.equal(rows[0].revokedAt, null);

    const [mail, ...more] = await alerts();
    assert.equal(more.length, 0);
    assert.equal(mail.to, EMAIL);
    assert.match(mail.text, /Hello Rahim,/);
    assert.match(mail.text, /Device: Windows \(desktop\)\nBrowser: Chrome\nLocation: Unavailable\nIP address: 203\.0\.113\.1\nWhen: .*Bangladesh time/);
    assert.match(mail.text, /https:\/\/shop\.example\.com\/account\/security/);
    for (const secret of [b.device!, b.cookies.get('ss_refresh')!, b.token, PASSWORD]) {
      assert.ok(!(mail.text + mail.html).includes(secret));
    }
  });

  it('on a phone', async () => {
    await createUser();
    await new Browser().signIn();
    await new Browser(IPHONE).signIn();
    const mails = await alerts();
    assert.equal(mails.length, 2);
    assert.ok(mails.some((m) => /Device: iOS \(mobile\)\nBrowser: Safari/.test(m.text)));
  });

  it('stores only a hash of the token, and keeps the token out of every reply', async () => {
    await createUser();
    const b = new Browser();
    const res = await b.login();
    const line = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('ss_device='))!;
    assert.match(line, /HttpOnly/);
    assert.match(line, /SameSite=Lax/);
    assert.match(line, /Path=\/api\/v1\/auth/);
    assert.match(line, /Max-Age=15552000/);
    assert.match(b.device!, /^[\w-]{43}$/);
    const row = (await UserDevice.findOne().lean())!;
    assert.equal(row.tokenHash, crypto.createHash('sha256').update(b.device!).digest('hex'));
    assert.ok(!JSON.stringify([row, res.body, await b.devices()]).includes(b.device!));
    assert.ok(!JSON.stringify(await b.devices()).includes(row.tokenHash));
  });

  it('is Secure in production', async () => {
    await createUser();
    await withEnv('COOKIE_SECURE', 'true', async () => {
      const res = await new Browser().login();
      assert.match((res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('ss_device='))!, /Secure/);
    });
  });
});

describe('a known device', () => {
  it('signs in without an email, after a sign-out too', async () => {
    await createUser();
    const b = await new Browser().signIn();
    const first = (await UserDevice.findOne().lean())!;
    assert.equal((await alerts()).length, 1);
    await b.call('post', '/logout');
    assert.ok(b.device, 'the browser keeps its token');
    // A browser update and another network: still the same device.
    b.userAgent = WINDOWS.replace('140', '141');
    b.ip = '198.51.100.7';
    await b.signIn();
    const rows = await UserDevice.find().lean();
    assert.equal(rows.length, 1);
    assert.ok(rows[0].lastSeenAt > first.lastSeenAt);
    assert.equal(rows[0].firstSeenAt.getTime(), first.firstSeenAt.getTime());
    assert.equal(rows[0].ip, '198.51.100.7');
    assert.equal((await b.devices())[0].browserVersion, '141');
    assert.equal((await alerts()).length, 1);
  });

  it('needs its own token: the same browser and IP address are not enough', async () => {
    await createUser();
    await new Browser().signIn();
    await new Browser().signIn();
    assert.equal(await UserDevice.countDocuments(), 2);
  });

  it('an invented or malformed token is not recognised', async () => {
    await createUser();
    for (const value of [crypto.randomBytes(32).toString('base64url'), 'nonsense', '....', '$ne']) {
      const b = new Browser();
      b.cookies.set('ss_device', value);
      await b.signIn();
      assert.notEqual(b.device, value);
    }
    assert.equal(await UserDevice.countDocuments(), 4);
  });

  it('one user’s token says nothing about another user', async () => {
    await createUser();
    await createUser(OTHER);
    const b = await new Browser().signIn();
    await b.signIn(OTHER);
    assert.deepEqual((await alerts()).map((m) => m.to).sort(), [OTHER, EMAIL]);
    // Both are known from now on, on this shared computer.
    await b.signIn();
    await b.signIn(OTHER);
    assert.equal(await UserDevice.countDocuments(), 2);
    assert.equal((await alerts()).length, 2);
  });

  it('that wasn’t used for too long is new again', async () => {
    await createUser();
    const b = await new Browser().signIn();
    const old = b.device;
    await UserDevice.updateMany({}, { expiresAt: new Date(Date.now() - 1000) });
    await b.signIn();
    assert.notEqual(b.device, old);
    const indexes = await UserDevice.collection.indexes();
    assert.equal(indexes.find((i) => i.key.expiresAt)?.expireAfterSeconds, 0);
    assert.ok(indexes.some((i) => i.key.user && i.key.tokenHash && i.unique));
  });
});

// ---------- When the email is sent ----------

describe('the alert', () => {
  it('is not sent for a wrong password', async () => {
    await createUser();
    const b = new Browser();
    assert.equal((await b.login(EMAIL, 'Wrong1234')).status, 401);
    assert.equal(b.device, undefined);
    assert.equal(await UserDevice.countDocuments(), 0);
    assert.equal((await alerts()).length, 0);
  });

  it('is not sent while sign-in is paused', async () => {
    await createUser();
    const b = new Browser();
    for (let i = 0; i < 5; i++) await b.login(EMAIL, 'Wrong1234');
    assert.equal((await b.login()).status, 423);
    assert.equal(await UserDevice.countDocuments(), 0);
    assert.equal((await alerts()).length, 0);
  });

  it('waits for the code of two-step sign-in', async () => {
    await createUser(EMAIL, { twoFactorEnabled: true, twoFactorMethod: 'email' });
    const b = new Browser();
    const res = await b.login();
    assert.equal(res.status, 202);
    assert.equal(b.device, undefined);
    const { challengeToken } = res.body.data.challenge;
    const code = /code is: (\d{6})/.exec(outbox[0].text)![1];
    await b.call('post', '/two-factor/verify', { challengeToken, code: code === '000000' ? '111111' : '000000' });
    assert.equal(await UserDevice.countDocuments(), 0);
    assert.equal((await alerts()).length, 0);
    assert.equal((await b.call('post', '/two-factor/verify', { challengeToken, code })).status, 200);
    assert.ok(b.device);
    assert.equal((await alerts()).length, 1);
  });

  it('is not sent for the sign-up itself', async () => {
    const b = new Browser();
    const form = { accountType: 'buyer', name: 'New One', email: EMAIL, password: PASSWORD, confirmPassword: PASSWORD, phone: '' };
    const { ticket } = (await b.call('post', '/register', form)).body.verification;
    const otp = /\b(\d{6})\b/.exec(outbox.at(-1)!.subject)![1];
    assert.equal((await b.call('post', '/verify-otp', { email: EMAIL, ticket, otp })).status, 201);
    assert.equal(await UserDevice.countDocuments(), 1);
    await b.signIn();
    assert.equal((await alerts()).length, 0);
  });

  it('covers Google sign-in, but not the account it creates', async () => {
    const verify = mock.method(OAuth2Client.prototype, 'verifyIdToken', async () => ({
      getPayload: () => ({ sub: 'g-1', email: EMAIL, email_verified: true, name: 'Rahim Ahmed' }),
    }));
    try {
      assert.equal((await new Browser().call('post', '/google', { credential: 'x' })).status, 201);
      assert.equal((await alerts()).length, 0);
      assert.equal((await new Browser(IPHONE).call('post', '/google', { credential: 'x' })).status, 200);
      assert.equal((await alerts()).length, 1);
    } finally {
      verify.mock.restore();
    }
  });

  it('a mail server that is down doesn’t stop the sign-in, and the email goes later', async () => {
    await createUser();
    mailFails = true;
    await new Browser().signIn();
    assert.equal((await alerts()).length, 0);
    assert.equal(await EmailJob.countDocuments({ status: 'pending' }), 1);
    mailFails = false;
    await EmailJob.updateMany({}, { nextAttemptAt: new Date(0) });
    assert.equal((await alerts()).length, 1);
  });

  it('a problem with the device records doesn’t stop the sign-in', async () => {
    await createUser();
    const create = mock.method(UserDevice, 'create', async () => {
      throw new Error('no');
    });
    try {
      const b = await new Browser().signIn();
      assert.equal(await b.signedIn(), true);
    } finally {
      create.mock.restore();
    }
  });

  it('is sent once for a browser that refuses cookies', async () => {
    await createUser();
    for (let i = 0; i < 4; i++) await new Browser().signIn();
    assert.equal((await alerts()).length, 1);
    // Another network is worth an email.
    await new Browser(WINDOWS, '198.51.100.9').signIn();
    assert.equal((await alerts()).length, 2);
  });

  it('is sent once for sign-ins at the same moment', async () => {
    await createUser();
    const replies = await Promise.all(Array.from({ length: 4 }, () => new Browser().login()));
    assert.ok(replies.every((r) => r.status === 200));
    assert.equal((await alerts()).length, 1);
    // A known device stays one device, however many requests it sends.
    const b = await new Browser(IPHONE).signIn();
    const before = await UserDevice.countDocuments();
    const cookies = new Map(b.cookies);
    await Promise.all(Array.from({ length: 4 }, () => Object.assign(new Browser(IPHONE), { cookies: new Map(cookies) }).login()));
    assert.equal(await UserDevice.countDocuments(), before);
  });

  it(`keeps at most ${MAX_DEVICES} devices`, async () => {
    const user = await createUser();
    const now = Date.now();
    await UserDevice.insertMany(
      Array.from({ length: MAX_DEVICES }, (_, i) => ({
        user: user._id, tokenHash: `h${i}`, firstSeenAt: new Date(now), lastSeenAt: new Date(now - (i + 1) * 1000), expiresAt: new Date(now + 1e9),
      })),
    );
    await new Browser().signIn();
    assert.equal(await UserDevice.countDocuments(), MAX_DEVICES);
    assert.equal(await UserDevice.countDocuments({ tokenHash: `h${MAX_DEVICES - 1}` }), 0, 'the least recently used goes');
  });
});

// ---------- Location ----------

describe('the approximate location', () => {
  const withService = (reply: () => Promise<Response>, fn: (calls: string[]) => Promise<void>) =>
    withEnv('IP_LOCATION_URL', 'https://geo.example.com/{ip}/json?key=SECRET', async () => {
      const calls: string[] = [];
      const fake = mock.method(globalThis, 'fetch', async (url: string) => {
        calls.push(url);
        return reply();
      });
      try {
        await fn(calls);
      } finally {
        fake.mock.restore();
      }
    });
  const json = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status });

  it('is in the email and in the list when a service is set up', async () => {
    await createUser();
    await withService(json({ city: 'Dhaka', country_name: 'Bangladesh', latitude: 23.8 }), async (calls) => {
      const b = await new Browser().signIn();
      assert.match((await alerts())[0].text, /Location: Dhaka, Bangladesh \(approximate\)/);
      assert.equal((await b.devices())[0].location, 'Dhaka, Bangladesh');
      assert.deepEqual(calls, ['https://geo.example.com/203.0.113.1/json?key=SECRET']);
    });
  });

  it('a service that fails changes nothing else', async () => {
    const warn = mock.method(console, 'warn', () => {});
    const broken = [json({}, 500), json('oops'), json(null), async () => Promise.reject(new TypeError('offline')), async () => new Response('<html>')];
    try {
      for (const reply of broken) {
        await UserDevice.deleteMany({});
        await EmailJob.deleteMany({});
        await User.deleteMany({});
        outbox.length = 0;
        await createUser();
        await withService(reply, async () => {
          await new Browser().signIn();
          assert.match((await alerts())[0].text, /Location: Unavailable/);
        });
      }
      assert.ok(!JSON.stringify(warn.mock.calls.map((c) => c.arguments)).includes('SECRET'));
    } finally {
      warn.mock.restore();
    }
  });

  it('a slow service doesn’t delay the sign-in', async () => {
    await createUser();
    let release = () => {};
    const slow = new Promise<void>((r) => (release = r));
    await withService(async () => slow.then(json({ country: 'BD' })), async () => {
      await new Browser().signIn();
      assert.equal((await alerts()).length, 0);
      release();
      assert.match((await alerts())[0].text, /Location: Bangladesh/);
    });
  });

  it('private and local addresses are never sent to the service', async () => {
    await withService(json({ city: 'Dhaka' }), async (calls) => {
      for (const ip of ['127.0.0.1', '::1', '::ffff:192.168.0.4', '10.1.2.3', '172.20.0.1', '169.254.1.1', 'fe80::1', 'fd00::1', '', 'x/../y']) {
        assert.equal(await locateIp(ip), '', ip);
      }
      assert.equal(calls.length, 0);
    });
    assert.ok(isPublicIp('8.8.8.8') && isPublicIp('2001:4860:4860::8888'));
    await withEnv('IP_LOCATION_URL', 'http://geo.example.com/{ip}', async () => assert.equal(await locateIp('8.8.8.8'), '', 'https only'));
  });

  it('browser versions', () => {
    assert.equal(browserVersion(WINDOWS), '140');
    assert.equal(browserVersion(IPHONE), '18');
    assert.equal(browserVersion(`${WINDOWS} Edg/139.0.0.0`), '139');
    assert.equal(browserVersion('curl/8'), '');
  });
});

// ---------- The devices list ----------

describe('managing devices', () => {
  const pair = async () => {
    await createUser();
    const laptop = await new Browser().signIn();
    const phone = await new Browser(IPHONE, '198.51.100.2').signIn();
    const devices = await laptop.devices();
    return { laptop, phone, here: devices[0], there: devices[1] };
  };

  it('lists them, this one first, with details', async () => {
    const { laptop, here, there } = await pair();
    assert.deepEqual([here.current, there.current], [true, false]);
    assert.deepEqual(there.device, { browser: 'Safari', os: 'iOS', type: 'mobile' });
    assert.deepEqual([there.status, there.signedIn, there.ip], ['trusted', true, '198.51.100.2']);
    const { device } = (await laptop.call('get', `/devices/${there.id}`)).body.data;
    assert.equal(device.sessions.length, 1);
    assert.equal(device.sessions[0].current, false);
  });

  it('signing one out ends its sessions only', async () => {
    const { laptop, phone, there } = await pair();
    assert.equal((await laptop.call('post', `/devices/${there.id}/sign-out`)).body.data.current, false);
    assert.equal(await phone.signedIn(), false);
    assert.equal((await phone.call('post', '/refresh')).status, 401);
    assert.equal(await laptop.signedIn(), true);
    assert.deepEqual((await laptop.devices()).map((d) => [d.status, d.signedIn]), [['trusted', true], ['trusted', false]]);
    await phone.signIn();
    assert.equal((await alerts()).length, 2, 'still recognised');
  });

  it('revoking one also stops recognising it: its next sign-in is reported', async () => {
    const { laptop, phone, there } = await pair();
    assert.equal((await alerts()).length, 2);
    const old = phone.device!;
    assert.equal((await laptop.call('post', `/devices/${there.id}/revoke`)).status, 200);
    assert.equal(await phone.signedIn(), false, 'its access token stops at once');
    assert.equal((await phone.call('post', '/refresh')).status, 401);
    assert.equal(await laptop.signedIn(), true);
    assert.equal((await laptop.devices())[1].status, 'revoked');
    // Again is harmless.
    assert.equal((await laptop.call('post', `/devices/${there.id}/revoke`)).status, 200);

    await phone.signIn();
    assert.ok(!phone.device!.includes(old), 'a new token');
    assert.equal((await alerts()).length, 3);
    assert.equal((await laptop.devices()).length, 3);
    // The old token is worth nothing, even after the owner signed in again.
    const thief = new Browser(IPHONE, '192.0.2.66');
    thief.cookies.set('ss_device', old);
    await thief.signIn();
    assert.equal((await alerts()).length, 4);
  });

  it('removing one does the same and takes it off the list', async () => {
    const { laptop, phone, there } = await pair();
    await alerts();
    assert.equal((await laptop.call('delete', `/devices/${there.id}`)).status, 200);
    assert.equal(await phone.signedIn(), false);
    assert.equal((await laptop.devices()).length, 1);
    assert.equal((await laptop.call('delete', `/devices/${there.id}`)).status, 404);
    await phone.signIn();
    assert.equal((await alerts()).length, 3);
  });

  it('revoking this device signs you out', async () => {
    const { laptop, here } = await pair();
    const res = await laptop.call('post', `/devices/${here.id}/revoke`);
    assert.equal(res.body.data.current, true);
    assert.equal(laptop.cookies.get('ss_refresh'), undefined);
    assert.equal(await laptop.signedIn(), false);
  });

  it('revoking all the others keeps this one', async () => {
    const { laptop, phone } = await pair();
    const tablet = await new Browser().signIn();
    // From before devices were tracked.
    await RefreshToken.updateMany({ device: new mongoose.Types.ObjectId((await tablet.devices())[0].id) }, { device: null });
    const res = await laptop.call('post', '/devices/revoke-all');
    assert.deepEqual(res.body.data, { devicesRevoked: 2, sessionsRevoked: 2 });
    assert.deepEqual([await laptop.signedIn(), await phone.signedIn(), await tablet.signedIn()], [true, false, false]);
    assert.deepEqual((await laptop.devices()).map((d) => d.status), ['trusted', 'revoked', 'revoked']);
  });

  it('needs a sign-in', async () => {
    const id = new mongoose.Types.ObjectId();
    const guest = new Browser();
    for (const [method, path] of [['get', ''], ['get', `/${id}`], ['post', `/${id}/sign-out`], ['post', `/${id}/revoke`], ['delete', `/${id}`], ['post', '/revoke-all']] as const) {
      assert.equal((await guest.call(method, `/devices${path}`)).status, 401);
    }
  });

  it('another user’s device can’t be seen or touched', async () => {
    const { phone, there } = await pair();
    await createUser(OTHER);
    const stranger = await new Browser().signIn(OTHER);
    assert.equal((await stranger.devices()).length, 1);
    for (const id of [there.id, String(new mongoose.Types.ObjectId()), 'nonsense']) {
      for (const [method, path] of [['get', ''], ['post', '/sign-out'], ['post', '/revoke'], ['delete', '']] as const) {
        const res = await stranger.call(method, `/devices/${id}${path}`);
        assert.equal(res.status, 404);
        assert.deepEqual(res.body, { success: false, code: 'NOT_FOUND', message: 'Device not found' });
      }
    }
    await stranger.call('post', '/devices/revoke-all');
    assert.equal(await phone.signedIn(), true);
  });

  it('is rate limited per account', async () => {
    const { laptop, phone } = await pair();
    await createUser(OTHER);
    const stranger = await new Browser().signIn(OTHER);
    await withEnv('DEVICE_RATE_LIMIT', '3', async () => {
      await laptop.call('get', '/devices');
      await laptop.call('get', '/devices');
      assert.equal((await phone.call('get', '/devices')).status, 429);
      assert.equal((await stranger.call('get', '/devices')).status, 200);
    });
  });
});

// ---------- Sessions ----------

describe('renewing a session', () => {
  it('keeps the device, and shows it as active', async () => {
    await createUser();
    const b = await new Browser().signIn();
    await UserDevice.updateMany({}, { lastSeenAt: new Date(Date.now() - 86_400_000) });
    assert.equal((await b.call('post', '/refresh')).status, 200);
    const [device] = await b.devices();
    assert.ok(Date.now() - new Date(device.lastSeenAt).getTime() < 60_000);
    assert.equal(device.current, true);
    assert.equal(await RefreshToken.countDocuments({ device: null }), 0);
    // Revoking it ends the renewed session as well.
    await b.call('post', `/devices/${device.id}/revoke`);
    assert.equal(await b.signedIn(), false);
  });

  it('adds a session from before devices were tracked, without an email', async () => {
    await createUser();
    const b = await new Browser().signIn();
    await alerts();
    outbox.length = 0;
    await UserDevice.deleteMany({});
    await RefreshToken.updateMany({}, { $unset: { device: 1 } });
    b.cookies.delete('ss_device');
    assert.equal((await b.devices()).length, 0);
    assert.equal((await b.call('post', '/refresh')).status, 200);
    assert.deepEqual((await b.devices()).map((d) => d.current), [true]);
    await b.signIn();
    assert.equal((await alerts()).length, 0);
  });

  it('a password change signs the others out, and they stay recognised', async () => {
    await createUser();
    const laptop = await new Browser().signIn();
    const phone = await new Browser(IPHONE).signIn();
    const newPassword = 'Better1234';
    const res = await request(app)
      .put('/api/v1/users/change-password')
      .set('Authorization', `Bearer ${laptop.token}`)
      .send({ currentPassword: PASSWORD, newPassword, confirmPassword: newPassword });
    assert.equal(res.status, 200);
    assert.equal(await phone.signedIn(), false);
    const sent = (await alerts()).length;
    assert.equal((await phone.login(EMAIL, newPassword)).status, 200);
    assert.equal((await alerts()).length, sent);
  });
});
