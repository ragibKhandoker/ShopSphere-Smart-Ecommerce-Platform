// Password sign-in pauses for 15 minutes after 5 wrong passwords in a row.
//
// Runs against an in-memory MongoDB, with the mailer replaced by a stub.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
// X-Forwarded-For stands in for visitors on different networks.
process.env.TRUST_PROXY = '1';
for (const name of ['LOGIN_RATE_LIMIT', 'LOGIN_GUESS_DAILY_LIMIT', 'FORGOT_PASSWORD_RATE_LIMIT', 'TWO_FACTOR_VERIFY_RATE_LIMIT']) {
  process.env[name] = '100000';
}
for (const name of ['CLIENT_URL', 'JWT_SECRET', 'OTP_SECRET', 'LOGIN_MAX_ATTEMPTS', 'LOGIN_LOCK_MINUTES']) delete process.env[name];

interface Mail {
  to: string;
  subject: string;
  text: string;
}
const outbox: Mail[] = [];
mock.module(new URL('../src/config/mailer.ts', import.meta.url).href, {
  namedExports: {
    // Every first sign-in causes one, in the background: see devices.test.ts.
    sendMail: async (mail: Mail) => {
      if (!/New Device Sign-in/.test(mail.subject)) outbox.push(mail);
    },
    isMailConfigured: () => true,
    verifyMailer: async () => true,
  },
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: RefreshToken } = await import('../src/models/RefreshToken.ts');
const { default: UnknownSignIn } = await import('../src/models/UnknownSignIn.ts');
const { default: PendingRegistration } = await import('../src/models/PendingRegistration.ts');
const { default: PasswordReset } = await import('../src/models/PasswordReset.ts');
const { default: TwoFactorChallenge } = await import('../src/models/TwoFactorChallenge.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { processEmailQueue } = await import('../src/services/emailService.ts');
const { ensureAdminAccount } = await import('../src/services/adminAccount.ts');

// ---------- Helpers ----------

type Res = request.Response;
const EMAIL = 'shopper@example.com';
const NOBODY = 'nobody@example.com';
const PASSWORD = 'Secret123';
const WRONG = 'Wrong1234';
const MINUTE = 60_000;

const createUser = (extra: Record<string, unknown> = {}) =>
  User.create({ name: 'Test Shopper', email: EMAIL, password: PASSWORD, isEmailVerified: true, ...extra });
const login = (password: string, { email = EMAIL, ip = '203.0.113.1' } = {}) =>
  request(app).post('/api/v1/auth/login').set('X-Forwarded-For', ip).send({ email, password });
const wrongTimes = async (times: number, options = {}) => {
  let res!: Res;
  for (let i = 0; i < times; i++) res = await login(WRONG, options);
  return res;
};
const counters = async () =>
  (await User.findOne({ email: EMAIL }).select('+failedLoginAttempts +lockedUntil +lastFailedLoginAt').lean()) as unknown as {
    failedLoginAttempts: number;
    lockedUntil: Date | null;
    lastFailedLoginAt: Date | null;
  };
const refused = (res: Res, status: number, code: string) => {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.code, code);
  assert.equal(res.headers['set-cookie'], undefined);
  assert.doesNotMatch(JSON.stringify(res.body), /accessToken|failedLogin/);
};
/** Moves the saved times back, as if this much time had passed. */
const passTime = async (ms: number) => {
  const move = { lockedUntil: { $subtract: ['$lockedUntil', ms] }, lastFailedLoginAt: { $subtract: ['$lastFailedLoginAt', ms] } };
  await User.collection.updateMany({}, [{ $set: move }]);
  await UnknownSignIn.collection.updateMany({}, [{ $set: move }]);
};

let mongo: MongoMemoryServer;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([User.init(), RefreshToken.init(), UnknownSignIn.init(), PendingRegistration.init(), EmailJob.init()]);
});
after(async () => {
  await processEmailQueue();
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  await processEmailQueue();
  outbox.length = 0;
  await Promise.all([
    User.deleteMany({}),
    RefreshToken.deleteMany({}),
    UnknownSignIn.deleteMany({}),
    PendingRegistration.deleteMany({}),
    PasswordReset.deleteMany({}),
    TwoFactorChallenge.deleteMany({}),
    EmailJob.deleteMany({}),
  ]);
});

// ---------- Counting ----------

describe('wrong passwords', () => {
  it('a right password signs in as before', async () => {
    await createUser();
    const res = await login(PASSWORD);
    assert.equal(res.status, 200);
    assert.doesNotMatch(JSON.stringify(res.body), /failedLoginAttempts|lockedUntil|lastFailedLoginAt/);
    const me = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${res.body.data.accessToken}`);
    assert.equal(me.status, 200);
    const cookie = /ss_refresh=[^;]+/.exec(String(res.headers['set-cookie']))![0];
    const renewed = await request(app).post('/api/v1/auth/refresh').set('X-Requested-With', 'XMLHttpRequest').set('Cookie', cookie);
    assert.equal(renewed.status, 200);
  });

  it('are counted one by one', async () => {
    await createUser();
    for (const left of [4, 3, 2, 1]) {
      const res = await login(WRONG);
      refused(res, 401, 'INVALID_CREDENTIALS');
      assert.equal(res.body.attemptsLeft, left);
      assert.equal(res.body.message, 'Invalid email or password');
    }
    const saved = await counters();
    assert.equal(saved.failedLoginAttempts, 4);
    assert.equal(saved.lockedUntil, null);
    assert.ok(saved.lastFailedLoginAt);
  });

  it('the fifth pauses sign-in for 15 minutes', async () => {
    await createUser();
    const res = await wrongTimes(5);
    refused(res, 423, 'ACCOUNT_TEMPORARILY_LOCKED');
    assert.equal(
      res.body.message,
      'Your sign-in has been temporarily paused because of 5 unsuccessful password attempts. Please try again after 15 minutes.',
    );
    assert.ok(res.body.retryAfter > 895 && res.body.retryAfter <= 900);
    assert.equal(res.headers['retry-after'], String(res.body.retryAfter));
    assert.equal(res.body.lockedUntil, (await counters()).lockedUntil!.toISOString());
  });

  it('start from zero after a sign-in', async () => {
    await createUser();
    await wrongTimes(4);
    assert.equal((await login(PASSWORD)).status, 200);
    assert.deepEqual(await counters().then((c) => [c.failedLoginAttempts, c.lockedUntil, c.lastFailedLoginAt]), [0, null, null]);
    assert.equal((await login(WRONG)).body.attemptsLeft, 4);
  });

  it('are counted for accounts saved before the fields existed', async () => {
    const user = await createUser();
    await User.collection.updateOne({ _id: user._id }, { $unset: { failedLoginAttempts: 1, lockedUntil: 1, lastFailedLoginAt: 1 } });
    assert.equal((await login(WRONG)).body.attemptsLeft, 4);
    refused(await wrongTimes(4), 423, 'ACCOUNT_TEMPORARILY_LOCKED');
  });

  it('from days ago are forgotten', async () => {
    await createUser();
    await wrongTimes(4);
    await passTime(26 * 60 * MINUTE);
    assert.equal((await login(WRONG)).body.attemptsLeft, 4);
  });

  it('a malformed request isn’t a try, and a counter can’t be sent along', async () => {
    const user = await createUser();
    refused(await request(app).post('/api/v1/auth/login').send({ email: EMAIL }), 400, 'VALIDATION_ERROR');
    const res = await request(app).post('/api/v1/auth/login').send({ email: EMAIL, password: WRONG, failedLoginAttempts: 0 });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'VALIDATION_ERROR');
    assert.equal((await counters()).failedLoginAttempts, 0);
    assert.ok(!('failedLoginAttempts' in user.toJSON()));
  });

  it('sent all at once can’t get past the limit', async () => {
    await createUser();
    const compare = mock.method(bcrypt, 'compare');
    const replies = await Promise.all(Array.from({ length: 20 }, () => login(WRONG)));
    const checked = compare.mock.callCount();
    compare.mock.restore();
    assert.equal(checked, 5, 'only five passwords were looked at');
    assert.equal(replies.filter((r) => r.status === 401).length, 4);
    assert.equal(replies.filter((r) => r.status === 423).length, 16);
    assert.equal((await counters()).failedLoginAttempts, 5);
  });

  it('from different networks count together', async () => {
    await createUser();
    for (let i = 1; i <= 4; i++) await login(WRONG, { ip: `198.51.100.${i}` });
    refused(await login(WRONG, { ip: '198.51.100.5' }), 423, 'ACCOUNT_TEMPORARILY_LOCKED');
    refused(await login(PASSWORD, { ip: '198.51.100.6' }), 423, 'ACCOUNT_TEMPORARILY_LOCKED');
  });

  it('only pause the account they were for', async () => {
    await createUser();
    await User.create({ name: 'Other One', email: 'other@example.com', password: PASSWORD });
    await wrongTimes(5);
    assert.equal((await login(PASSWORD, { email: 'other@example.com' })).status, 200);
  });
});

// ---------- During and after the pause ----------

describe('a pause', () => {
  it('refuses the right password too, without looking at it or getting longer', async () => {
    await createUser();
    await wrongTimes(5);
    const { lockedUntil } = await counters();
    await passTime(5 * MINUTE);
    const compare = mock.method(bcrypt, 'compare');
    for (const password of [PASSWORD, WRONG, PASSWORD]) {
      const res = await login(password);
      refused(res, 423, 'ACCOUNT_TEMPORARILY_LOCKED');
      assert.ok(res.body.retryAfter <= 600 && res.body.retryAfter > 590);
      assert.match(res.body.message, /after 10 minutes/);
    }
    assert.equal(compare.mock.callCount(), 0);
    compare.mock.restore();
    const now = await counters();
    assert.equal(now.lockedUntil!.getTime(), lockedUntil!.getTime() - 5 * MINUTE);
    assert.equal(now.failedLoginAttempts, 5);
  });

  it('ends by itself', async () => {
    await createUser();
    await wrongTimes(5);
    await passTime(15 * MINUTE + 1000);
    assert.equal((await login(PASSWORD)).status, 200);
    assert.equal((await counters()).lockedUntil, null);
  });

  it('is followed by five new tries', async () => {
    await createUser();
    await wrongTimes(5);
    await passTime(15 * MINUTE + 1000);
    const res = await login(WRONG);
    refused(res, 401, 'INVALID_CREDENTIALS');
    assert.equal(res.body.attemptsLeft, 4);
    refused(await wrongTimes(4), 423, 'ACCOUNT_TEMPORARILY_LOCKED');
  });

  it('leaves devices that are signed in alone', async () => {
    await createUser();
    const token = (await login(PASSWORD)).body.data.accessToken;
    await wrongTimes(5);
    assert.equal((await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`)).status, 200);
  });

  it('follows the settings', async () => {
    await createUser();
    Object.assign(process.env, { LOGIN_MAX_ATTEMPTS: '3', LOGIN_LOCK_MINUTES: '30' });
    try {
      const res = await wrongTimes(3);
      refused(res, 423, 'ACCOUNT_TEMPORARILY_LOCKED');
      assert.match(res.body.message, /3 unsuccessful.* after 30 minutes/);
    } finally {
      delete process.env.LOGIN_MAX_ATTEMPTS;
      delete process.env.LOGIN_LOCK_MINUTES;
    }
  });

  it('ends with a password reset', async () => {
    await createUser();
    await wrongTimes(5);
    await request(app).post('/api/v1/auth/forgot-password').send({ email: EMAIL });
    const code = /code is: (\d{6})/.exec(outbox.find((m) => /code is: \d{6}/.test(m.text))!.text)![1];
    const { resetToken } = (await request(app).post('/api/v1/auth/verify-reset-code').send({ email: EMAIL, code })).body.data;
    const newPassword = 'Better1234';
    assert.equal((await request(app).post('/api/v1/auth/reset-password').send({ resetToken, newPassword, confirmPassword: newPassword })).status, 200);
    assert.equal((await login(newPassword)).status, 200);
  });

  it('ends when the server’s operator sets the admin password', async () => {
    await createUser({ role: 'admin' });
    await wrongTimes(5);
    Object.assign(process.env, { ADMIN_EMAIL: EMAIL, ADMIN_PASSWORD: 'Operator123' });
    try {
      await ensureAdminAccount({ resetPassword: true });
      assert.equal((await login('Operator123')).status, 200);
    } finally {
      delete process.env.ADMIN_EMAIL;
      delete process.env.ADMIN_PASSWORD;
    }
  });
});

// ---------- Emails without an account ----------

describe('an email without an account', () => {
  it('gets exactly the same answers', async () => {
    await createUser();
    for (let i = 0; i < 7; i++) {
      const [known, unknown] = [await login(WRONG), await login(WRONG, { email: NOBODY })];
      assert.equal(unknown.status, known.status);
      const same = ({ lockedUntil: _a, retryAfter: _b, ...rest }: Record<string, unknown>) => rest;
      assert.deepEqual(same(unknown.body), same(known.body));
      assert.deepEqual(Object.keys(unknown.body), Object.keys(known.body));
    }
  });

  it('creates no user, and keeps neither the email nor the row for long', async () => {
    await wrongTimes(2, { email: NOBODY });
    assert.equal(await User.countDocuments(), 0);
    const rows = await UnknownSignIn.find().lean();
    assert.equal(rows.length, 1);
    assert.doesNotMatch(JSON.stringify(rows), /nobody/);
    assert.ok(rows[0].expiresAt.getTime() < Date.now() + 26 * 60 * MINUTE);
    const indexes = await UnknownSignIn.collection.indexes();
    assert.equal(indexes.find((i) => i.key.expiresAt)?.expireAfterSeconds, 0);
  });

  it('tried all at once can’t get past the limit either', async () => {
    const replies = await Promise.all(Array.from({ length: 15 }, () => login(WRONG, { email: NOBODY })));
    assert.equal(replies.filter((r) => r.status === 401).length, 4, JSON.stringify(replies.map((r) => r.status)));
    assert.equal(await UnknownSignIn.countDocuments(), 1);
  });

  it('that is waiting for its sign-up code is protected too', async () => {
    const pending = () =>
      PendingRegistration.create({
        email: NOBODY, name: 'New One', role: 'customer', existingAccount: false, passwordHash: bcrypt.hashSync(PASSWORD, 4),
        ticketHash: 'x', otpHash: 'x', otpExpiresAt: new Date(Date.now() + MINUTE), lastSentAt: new Date(0), sendWindowStart: new Date(0),
        expiresAt: new Date(Date.now() + 30 * MINUTE),
      });
    await pending();
    await wrongTimes(4, { email: NOBODY });
    refused(await login(PASSWORD, { email: NOBODY }), 403, 'EMAIL_NOT_VERIFIED');
    assert.equal(await UnknownSignIn.countDocuments(), 0);
    refused(await wrongTimes(5, { email: NOBODY }), 423, 'ACCOUNT_TEMPORARILY_LOCKED');
    refused(await login(PASSWORD, { email: NOBODY }), 423, 'ACCOUNT_TEMPORARILY_LOCKED');
  });
});

// ---------- Limits per network ----------

describe('limits per network', () => {
  const withLimit = async (name: string, value: string, fn: () => Promise<void>) => {
    process.env[name] = value;
    try {
      await fn();
    } finally {
      process.env[name] = '100000';
    }
  };

  it('stop one that tries many accounts', async () => {
    await withLimit('LOGIN_RATE_LIMIT', '10', async () => {
      for (let i = 0; i < 10; i++) refused(await login(WRONG, { email: `a${i}@example.com`, ip: '192.0.2.10' }), 401, 'INVALID_CREDENTIALS');
      const res = await login(WRONG, { email: 'a11@example.com', ip: '192.0.2.10' });
      refused(res, 429, 'RATE_LIMITED');
      assert.ok(res.body.retryAfter > 0);
      assert.equal((await login(WRONG, { email: 'a11@example.com', ip: '192.0.2.11' })).status, 401);
    });
  });

  it('keep one attacker from pausing an account again and again', async () => {
    await createUser();
    const attacker = { ip: '192.0.2.20' };
    await withLimit('LOGIN_GUESS_DAILY_LIMIT', '10', async () => {
      for (let pause = 0; pause < 2; pause++) {
        refused(await wrongTimes(5, attacker), 423, 'ACCOUNT_TEMPORARILY_LOCKED');
        // Refused without a check: not a guess.
        if (pause === 0) refused(await login(WRONG, attacker), 423, 'ACCOUNT_TEMPORARILY_LOCKED');
        await passTime(16 * MINUTE);
      }
      refused(await wrongTimes(5, attacker), 429, 'RATE_LIMITED');
      // Their tries no longer reach the account: the owner signs in.
      assert.equal((await login(PASSWORD, { ip: '192.0.2.21' })).status, 200);
      assert.equal((await login(WRONG, { ...attacker, email: 'other@example.com' })).status, 401);
    });
  });
});

// ---------- With the other features ----------

describe('two-step sign-in', () => {
  it('starts only after the right password, and wrong codes aren’t wrong passwords', async () => {
    await createUser({ twoFactorEnabled: true, twoFactorMethod: 'email' });
    await wrongTimes(3);
    assert.equal(outbox.length, 0);
    const res = await login(PASSWORD);
    assert.equal(res.status, 202);
    assert.equal(res.headers['set-cookie'], undefined);
    assert.equal((await counters()).failedLoginAttempts, 0);

    const { challengeToken } = res.body.data.challenge;
    const code = /code is: (\d{6})/.exec(outbox[0].text)![1];
    const wrongCode = code === '000000' ? '111111' : '000000';
    refused(await request(app).post('/api/v1/auth/two-factor/verify').send({ challengeToken, code: wrongCode }), 400, 'OTP_INVALID');
    assert.equal((await counters()).failedLoginAttempts, 0);
    assert.equal((await request(app).post('/api/v1/auth/two-factor/verify').send({ challengeToken, code })).status, 200);
  });

  it('sends no code during a pause', async () => {
    await createUser({ twoFactorEnabled: true, twoFactorMethod: 'email' });
    await wrongTimes(5);
    refused(await login(PASSWORD), 423, 'ACCOUNT_TEMPORARILY_LOCKED');
    assert.equal(await TwoFactorChallenge.countDocuments(), 0);
  });
});

describe('the security alert', () => {
  /** It is queued after the reply. */
  const alerts = async () => {
    await new Promise((r) => setTimeout(r, 200));
    await processEmailQueue();
    return outbox.filter((m) => /Sign-in Has Been/.test(m.subject));
  };

  it('tells the owner, once a day at most', async () => {
    await createUser();
    await wrongTimes(4);
    assert.equal((await alerts()).length, 0);
    await login(WRONG);
    const [mail] = await alerts();
    assert.equal(mail.to, EMAIL);
    assert.equal(mail.subject, 'Security Alert: Your Account Sign-in Has Been Temporarily Paused');
    assert.match(mail.text, /5 incorrect password attempts/);
    assert.match(mail.text, /15 minutes/);
    assert.match(mail.text, /\/forgot-password/);
    assert.ok(!mail.text.includes(WRONG));

    await passTime(16 * MINUTE);
    await wrongTimes(5);
    // Two only if this ran exactly over midnight.
    assert.ok((await EmailJob.countDocuments({ key: /sign_in_paused/ })) <= 1 || new Date().getUTCHours() === 0);
  });

  it('goes to nobody for an email without an account', async () => {
    await wrongTimes(5, { email: NOBODY });
    assert.equal((await alerts()).length, 0);
  });
});
