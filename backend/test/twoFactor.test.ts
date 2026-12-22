// Two-step sign-in by email code: turning it on and off, signing in, resending, limits and abuse.
//
// Runs against an in-memory MongoDB, with the mailer and Google's token check replaced by stubs.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
process.env.GOOGLE_CLIENT_ID = 'test-client';
for (const name of ['LOGIN', 'TWO_FACTOR_VERIFY', 'TWO_FACTOR_RESEND', 'TWO_FACTOR_SETTINGS', 'FORGOT_PASSWORD']) {
  process.env[`${name}_RATE_LIMIT`] = '100000';
}
for (const name of ['CLIENT_URL', 'JWT_SECRET', 'OTP_SECRET', 'OTP_MAX_ATTEMPTS', 'OTP_MAX_SENDS_PER_HOUR', 'OTP_RESEND_COOLDOWN_SECONDS']) {
  delete process.env[name];
}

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
      if (mailFails) throw new Error('535 login for smtp-user refused');
      // Every first sign-in causes one, in the background: see devices.test.ts.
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
const { default: RefreshToken } = await import('../src/models/RefreshToken.ts');
const { default: TwoFactorChallenge } = await import('../src/models/TwoFactorChallenge.ts');
const { default: PasswordReset } = await import('../src/models/PasswordReset.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { ensureAdminAccount } = await import('../src/services/adminAccount.ts');

// ---------- Helpers ----------

type Res = request.Response;
const EMAIL = 'shopper@example.com';
const PASSWORD = 'Secret123';
const CODE = /Your verification code is: (\d{6})/;
const MINUTE = 60_000;

// Security alerts go to the same outbox.
const codeMails = () => outbox.filter((m) => CODE.test(m.text));
const lastCode = () => CODE.exec(codeMails().at(-1)!.text)![1];
const otherCode = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

const createUser = (extra: Record<string, unknown> = {}) =>
  User.create({ name: 'Test Shopper', email: EMAIL, password: PASSWORD, isEmailVerified: true, ...extra });
const protectedUser = (extra: Record<string, unknown> = {}) =>
  createUser({ twoFactorEnabled: true, twoFactorMethod: 'email', twoFactorEnabledAt: new Date(), ...extra });

const login = (extra: Record<string, unknown> = {}) =>
  request(app).post('/api/v1/auth/login').send({ email: EMAIL, password: PASSWORD, ...extra });
const twoFactor = (method: 'post' | 'patch') => (path: string, body: object, token?: string) => {
  const req = request(app)[method](`/api/v1/auth/two-factor/${path}`);
  if (token) req.set('Authorization', `Bearer ${token}`);
  return req.send(body);
};
const post = twoFactor('post');
const patch = twoFactor('patch');

/** Nothing in the reply can be used to act as the user. */
const noSession = (res: Res) => {
  assert.equal(res.headers['set-cookie'], undefined);
  assert.doesNotMatch(JSON.stringify(res.body), /accessToken|refreshToken|eyJ/);
};
const refused = (res: Res, status: number, code: string) => {
  assert.equal(res.status, status, JSON.stringify(res.body));
  assert.equal(res.body.code, code);
  noSession(res);
};
/** The password step of an account with two-step sign-in. */
const challenge = async (extra: Record<string, unknown> = {}) => {
  const res = await login(extra);
  assert.equal(res.status, 202, JSON.stringify(res.body));
  return { res, challengeToken: res.body.data.challenge.challengeToken as string, code: lastCode() };
};
/** Makes the only challenge older, as if this much time had passed. */
const passTime = async (ms: number) => {
  const doc = await TwoFactorChallenge.findOne().lean();
  const fields = ['lastSentAt', 'sendWindowStart', 'dayWindowStart', 'otpExpiresAt', 'tokenExpiresAt'] as const;
  await TwoFactorChallenge.updateOne({}, Object.fromEntries(fields.map((f) => [f, new Date(doc![f].getTime() - ms)])));
};
const signedInToken = async () => (await login()).body.data.accessToken as string;

let mongo: MongoMemoryServer;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([User.init(), RefreshToken.init(), TwoFactorChallenge.init(), PasswordReset.init(), EmailJob.init()]);
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  outbox.length = 0;
  mailFails = false;
  await Promise.all([
    User.deleteMany({}),
    RefreshToken.deleteMany({}),
    TwoFactorChallenge.deleteMany({}),
    PasswordReset.deleteMany({}),
    EmailJob.deleteMany({}),
  ]);
});

// ---------- Signing in ----------

describe('signing in', () => {
  it('is unchanged while two-step sign-in is off', async () => {
    await createUser();
    const res = await login();
    assert.equal(res.status, 200);
    assert.ok(res.body.data.accessToken);
    assert.equal(res.body.data.user.twoFactorEnabled, false);
    assert.match(String(res.headers['set-cookie']), /ss_refresh=/);
    assert.equal(outbox.length, 0);
  });

  it('is unchanged for accounts saved before the fields existed', async () => {
    const user = await createUser();
    await User.collection.updateOne({ _id: user._id }, { $unset: { twoFactorEnabled: 1, twoFactorMethod: 1, twoFactorEnabledAt: 1 } });
    assert.equal((await login()).status, 200);
  });

  it('gives a challenge and no session after the password', async () => {
    await protectedUser();
    const { res, challengeToken, code } = await challenge();
    noSession(res);
    assert.equal(res.body.data.twoFactorRequired, true);
    assert.equal(res.body.data.user, undefined);
    assert.deepEqual(res.body.data.challenge, {
      challengeToken,
      email: 'sh***@example.com',
      codeLength: 6,
      expiresIn: 300,
      resendIn: 60,
      maxAttempts: 5,
    });
    assert.ok(!JSON.stringify({ ...res.body.data.challenge, challengeToken: '' }).includes(code), 'the code is only in the email');
    assert.equal(await RefreshToken.countDocuments(), 0);

    // The challenge token is neither an access token nor a refresh token.
    const me = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${challengeToken}`);
    assert.equal(me.status, 401);
    const renewed = await request(app)
      .post('/api/v1/auth/refresh')
      .set('X-Requested-With', 'XMLHttpRequest')
      .set('Cookie', `ss_refresh=${challengeToken}`);
    assert.equal(renewed.status, 401);
  });

  it('sends the code in the branded email', async () => {
    await protectedUser();
    const { code } = await challenge();
    const [mail] = outbox;
    assert.equal(mail.to, EMAIL);
    assert.equal(mail.subject, 'Your Two-Step Login Verification Code');
    assert.match(mail.html, /Hello Test,/);
    assert.match(mail.html, /<strong>5 minutes<\/strong>/);
    assert.match(mail.text, /Wasn't you\?/);
    assert.ok(mail.text.includes(code) && !mail.text.includes(PASSWORD));
  });

  it('opens the normal session with the right code', async () => {
    await protectedUser({ role: 'admin' });
    const { challengeToken, code } = await challenge();
    const res = await post('verify', { challengeToken, code });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.user.email, EMAIL);
    assert.equal(res.body.data.user.role, 'admin');
    assert.match(String(res.headers['set-cookie']), /ss_refresh=.*HttpOnly/);
    const me = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${res.body.data.accessToken}`);
    assert.equal(me.status, 200);

    const cookie = /ss_refresh=[^;]+/.exec(String(res.headers['set-cookie']))![0];
    const renewed = await request(app).post('/api/v1/auth/refresh').set('X-Requested-With', 'XMLHttpRequest').set('Cookie', cookie);
    assert.equal(renewed.status, 200);
  });

  it('keeps the "Keep me signed in" choice', async () => {
    await protectedUser();
    const { challengeToken, code } = await challenge({ remember: false });
    const res = await post('verify', { challengeToken, code });
    assert.equal(res.status, 200);
    const refreshCookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('ss_refresh='))!;
    assert.doesNotMatch(refreshCookie, /Expires|Max-Age/i);
  });

  it('says nothing about two-step sign-in without the right password', async () => {
    await protectedUser();
    const wrong = await login({ password: 'Wrong1234' });
    const unknown = await login({ email: 'nobody@example.com' });
    refused(wrong, 401, 'INVALID_CREDENTIALS');
    assert.deepEqual(wrong.body, unknown.body);
    assert.equal(outbox.length, 0);
  });

  it('still refuses deactivated accounts and non-admins before any code is sent', async () => {
    const user = await protectedUser();
    refused(await login({ loginAs: 'admin' }), 403, 'NOT_ADMIN');
    await User.updateOne({ _id: user._id }, { isActive: false });
    refused(await login(), 403, 'ACCOUNT_DISABLED');
    assert.equal(outbox.length, 0);
  });

  it('refuses an account deactivated while the code was on its way', async () => {
    const user = await protectedUser();
    const { challengeToken, code } = await challenge();
    await User.updateOne({ _id: user._id }, { isActive: false });
    refused(await post('resend', { challengeToken }), 400, 'SESSION_INVALID');
    refused(await post('verify', { challengeToken, code }), 403, 'ACCOUNT_DISABLED');
  });

  it('asks for the code after Google too', async () => {
    await protectedUser({ googleId: 'g-1' });
    googleProfile = { sub: 'g-1', email: EMAIL, email_verified: true, name: 'Test Shopper' };
    const res = await request(app).post('/api/v1/auth/google').send({ credential: 'x' });
    assert.equal(res.status, 202);
    noSession(res);
    const done = await post('verify', { challengeToken: res.body.data.challenge.challengeToken, code: lastCode() });
    assert.equal(done.status, 200);
  });
});

// ---------- Codes ----------

describe('codes', () => {
  it('are stored only as hashes', async () => {
    await protectedUser();
    const { challengeToken, code } = await challenge();
    const row = (await TwoFactorChallenge.collection.findOne())!;
    assert.match(row.otpHash, /^[0-9a-f]{64}$/);
    assert.match(row.tokenHash, /^[0-9a-f]{64}$/);
    assert.ok(!Object.values(row).includes(code) && !Object.values(row).includes(challengeToken));
    assert.equal((await User.findOne().lean())!.twoFactorMethod, 'email');
  });

  it('count wrong tries, and lock after five', async () => {
    await protectedUser();
    const { challengeToken, code } = await challenge();
    for (const left of [4, 3, 2, 1]) {
      const res = await post('verify', { challengeToken, code: otherCode(code) });
      refused(res, 400, 'OTP_INVALID');
      assert.equal(res.body.attemptsLeft, left);
    }
    refused(await post('verify', { challengeToken, code: otherCode(code) }), 429, 'OTP_LOCKED');
    refused(await post('verify', { challengeToken, code }), 429, 'OTP_LOCKED');

    // Entering the password again doesn't give five more tries at once…
    refused(await login(), 429, 'OTP_COOLDOWN');
    // …but the account isn't locked for good.
    await passTime(MINUTE + 1000);
    assert.equal((await post('resend', { challengeToken })).status, 200);
    assert.equal((await post('verify', { challengeToken, code: lastCode() })).status, 200);
  });

  it('guessed in parallel can’t exceed the limit', async () => {
    await protectedUser();
    const { challengeToken, code } = await challenge();
    const replies = await Promise.all(Array.from({ length: 12 }, () => post('verify', { challengeToken, code: otherCode(code) })));
    assert.equal(replies.filter((r) => r.body.code === 'OTP_INVALID').length, 4);
    refused(await post('verify', { challengeToken, code }), 429, 'OTP_LOCKED');
  });

  it('expire after five minutes', async () => {
    await protectedUser();
    const { challengeToken, code } = await challenge();
    await passTime(5 * MINUTE + 1000);
    refused(await post('verify', { challengeToken, code }), 400, 'OTP_EXPIRED');
  });

  it('work once', async () => {
    await protectedUser();
    const { challengeToken, code } = await challenge();
    assert.equal((await post('verify', { challengeToken, code })).status, 200);
    refused(await post('verify', { challengeToken, code }), 400, 'OTP_USED');
    refused(await post('resend', { challengeToken }), 400, 'SESSION_INVALID');
    assert.equal(await RefreshToken.countDocuments(), 1);
  });

  it('sent several times at the same moment open one session', async () => {
    await protectedUser();
    const { challengeToken, code } = await challenge();
    const replies = await Promise.all(Array.from({ length: 5 }, () => post('verify', { challengeToken, code })));
    assert.equal(replies.filter((r) => r.status === 200).length, 1);
    assert.equal(await RefreshToken.countDocuments(), 1);
  });

  it('need the token they belong to', async () => {
    await protectedUser();
    const { code } = await challenge();
    refused(await post('verify', { challengeToken: 'A'.repeat(43), code }), 400, 'SESSION_INVALID');
    refused(await post('verify', { challengeToken: 'nope', code }), 400, 'SESSION_INVALID');
    refused(await post('verify', { code }), 400, 'SESSION_INVALID');
  });

  it('never go by a user id in the request', async () => {
    const user = await protectedUser();
    const { challengeToken, code } = await challenge();
    refused(await post('verify', { challengeToken, code, userId: user._id }), 400, 'VALIDATION_ERROR');
    refused(await post('verify', { challengeToken, code: '12' }), 400, 'VALIDATION_ERROR');
  });

  it('of another user don’t work with this one’s token', async () => {
    await protectedUser();
    await User.create({ name: 'Other One', email: 'other@example.com', password: PASSWORD, twoFactorEnabled: true });
    const mine = await challenge();
    await challenge({ email: 'other@example.com' });
    const theirs = lastCode();
    if (theirs !== mine.code) refused(await post('verify', { challengeToken: mine.challengeToken, code: theirs }), 400, 'OTP_INVALID');
    const done = await post('verify', { challengeToken: mine.challengeToken, code: mine.code });
    assert.equal(done.body.data.user.email, EMAIL);
  });
});

// ---------- A new code ----------

describe('asking for another code', () => {
  it('waits a minute, then replaces the old code', async () => {
    await protectedUser();
    const { challengeToken, code } = await challenge();
    const early = await post('resend', { challengeToken });
    refused(early, 429, 'OTP_COOLDOWN');
    assert.ok(early.body.retryAfter > 50 && early.body.retryAfter <= 60);
    assert.equal(early.headers['retry-after'], String(early.body.retryAfter));

    await passTime(MINUTE + 1000);
    const res = await post('resend', { challengeToken });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    noSession(res);
    assert.equal(res.body.data.challenge.resendIn, 60);
    const fresh = lastCode();
    if (fresh !== code) refused(await post('verify', { challengeToken, code }), 400, 'OTP_INVALID');
    assert.equal((await post('verify', { challengeToken, code: fresh })).status, 200);
  });

  it('needs a challenge that is still open', async () => {
    await protectedUser();
    const { challengeToken } = await challenge();
    refused(await post('resend', { challengeToken: 'B'.repeat(43) }), 400, 'SESSION_INVALID');
    await passTime(16 * MINUTE);
    refused(await post('resend', { challengeToken }), 400, 'SESSION_INVALID');
    assert.equal(codeMails().length, 1);
  });

  it('is limited per hour and per day', async () => {
    await protectedUser();
    const { challengeToken } = await challenge();
    const aMinuteLater = async () => {
      await passTime(MINUTE + 1000);
      await TwoFactorChallenge.updateOne({}, { tokenExpiresAt: new Date(Date.now() + 15 * MINUTE) });
    };
    for (let sent = 1; sent < 5; sent++) {
      await aMinuteLater();
      assert.equal((await post('resend', { challengeToken })).status, 200);
    }
    await aMinuteLater();
    refused(await post('resend', { challengeToken }), 429, 'OTP_LIMIT');

    await TwoFactorChallenge.updateOne({}, { daySendCount: 20 });
    await passTime(61 * MINUTE);
    const res = await login();
    refused(res, 429, 'OTP_LIMIT');
    assert.match(res.body.message, /in 23 hours/);

    await passTime(24 * 60 * MINUTE);
    await challenge();
  });

  it('asked for twice at the same moment sends one', async () => {
    await protectedUser();
    const { challengeToken } = await challenge();
    await passTime(MINUTE + 1000);
    const replies = await Promise.all([post('resend', { challengeToken }), post('resend', { challengeToken })]);
    assert.deepEqual(replies.map((r) => r.status).sort(), [200, 429]);
    assert.equal(codeMails().length, 2);
  });
});

describe('entering the password again before the code', () => {
  it('moves the code to the new attempt without another email', async () => {
    await protectedUser();
    const first = await challenge();
    await post('verify', { challengeToken: first.challengeToken, code: otherCode(first.code) });
    const second = await challenge();
    assert.equal(codeMails().length, 1);
    assert.notEqual(second.challengeToken, first.challengeToken);
    refused(await post('verify', { challengeToken: first.challengeToken, code: first.code }), 400, 'SESSION_INVALID');
    // The wrong try above still counts.
    assert.equal((await post('verify', { challengeToken: second.challengeToken, code: otherCode(first.code) })).body.attemptsLeft, 3);
    assert.equal((await post('verify', { challengeToken: second.challengeToken, code: first.code })).status, 200);
  });

  it('sends a new code later on', async () => {
    await protectedUser();
    const first = await challenge();
    await passTime(MINUTE + 1000);
    await challenge();
    assert.equal(codeMails().length, 2);
    refused(await post('verify', { challengeToken: first.challengeToken, code: first.code }), 400, 'SESSION_INVALID');
  });

  it('sends a new code at once after a finished sign-in', async () => {
    await protectedUser();
    const first = await challenge();
    await post('verify', { challengeToken: first.challengeToken, code: first.code });
    const second = await challenge();
    assert.equal(codeMails().length, 2);
    assert.equal((await post('verify', { challengeToken: second.challengeToken, code: second.code })).status, 200);
  });

  it('several times at once ends with one attempt that works', async () => {
    await protectedUser();
    const replies = await Promise.all([login(), login(), login()]);
    assert.ok(replies.every((r) => r.status === 202), JSON.stringify(replies.map((r) => r.body)));
    assert.equal(codeMails().length, 1);
    let signedIn = 0;
    for (const r of replies) {
      const res = await post('verify', { challengeToken: r.body.data.challenge.challengeToken, code: lastCode() });
      if (res.status === 200) signedIn++;
    }
    assert.equal(signedIn, 1);
  });
});

describe('when the email can’t be sent', () => {
  it('signs nobody in, tells nothing about the mail server, and can be tried again', async () => {
    await protectedUser();
    mailFails = true;
    const res = await login();
    refused(res, 503, 'EMAIL_SEND_FAILED');
    assert.doesNotMatch(JSON.stringify(res.body), /smtp|535/i);
    assert.equal(await RefreshToken.countDocuments(), 0);

    mailFails = false;
    const { challengeToken, code } = await challenge();
    await passTime(MINUTE + 1000);
    mailFails = true;
    refused(await post('resend', { challengeToken }), 503, 'EMAIL_SEND_FAILED');
    refused(await post('verify', { challengeToken, code }), 400, 'OTP_EXPIRED');
    mailFails = false;
    assert.equal((await post('resend', { challengeToken })).status, 200);
    assert.equal((await post('verify', { challengeToken, code: lastCode() })).status, 200);
  });
});

// ---------- On and off ----------

describe('turning it on', () => {
  it('takes the password and then a code', async () => {
    await createUser({ isEmailVerified: false });
    const token = await signedInToken();
    const res = await patch('enable', { currentPassword: PASSWORD }, token);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(outbox[0].subject, 'Your Two-Step Sign-In Setup Code');
    const { challengeToken } = res.body.data.challenge;
    const code = lastCode();
    assert.equal((await User.findOne())!.twoFactorEnabled, false, 'not before the code');
    assert.equal((await login()).status, 200);

    // This code turns the setting on; it can't sign anyone in.
    refused(await post('verify', { challengeToken, code }), 400, 'SESSION_INVALID');
    refused(await post('enable/verify', { challengeToken, code: otherCode(code) }, token), 400, 'OTP_INVALID');

    const on = await post('enable/verify', { challengeToken, code }, token);
    assert.equal(on.status, 200, JSON.stringify(on.body));
    assert.equal(on.body.user.twoFactorEnabled, true);
    const user = (await User.findOne())!;
    assert.equal(user.twoFactorMethod, 'email');
    assert.ok(user.twoFactorEnabledAt && user.isEmailVerified && user.emailVerifiedAt);
    assert.equal(await EmailJob.countDocuments({ key: /two_factor_enabled/ }), 1);
    assert.equal((await login()).status, 202);
    refused(await patch('enable', { currentPassword: PASSWORD }, token), 409, 'TWO_FACTOR_ALREADY_ENABLED');
  });

  it('is refused without a session, the right password, or a password at all', async () => {
    await createUser({ googleId: 'g-2' });
    refused(await patch('enable', { currentPassword: PASSWORD }), 401, 'NO_TOKEN');
    refused(await post('enable/verify', { challengeToken: 'A'.repeat(43), code: '123456' }), 401, 'NO_TOKEN');
    const token = await signedInToken();
    const wrong = await patch('enable', { currentPassword: 'Wrong1234' }, token);
    refused(wrong, 400, 'VALIDATION_ERROR');
    assert.ok(wrong.body.errors.currentPassword);
    refused(await patch('enable', {}, token), 400, 'VALIDATION_ERROR');
    await User.updateOne({}, { $unset: { password: 1 } });
    refused(await patch('enable', { currentPassword: PASSWORD }, token), 403, 'PASSWORD_REQUIRED');
    assert.equal(outbox.length, 0);
  });

  it('can’t be finished by another user, or after the address changed', async () => {
    await createUser();
    await User.create({ name: 'Other One', email: 'other@example.com', password: PASSWORD });
    const token = await signedInToken();
    const other = (await login({ email: 'other@example.com' })).body.data.accessToken;
    const { challengeToken } = (await patch('enable', { currentPassword: PASSWORD }, token)).body.data.challenge;
    refused(await post('enable/verify', { challengeToken, code: lastCode() }, other), 400, 'SESSION_INVALID');
    await User.updateOne({ email: EMAIL }, { email: 'new@example.com' });
    refused(await post('enable/verify', { challengeToken, code: lastCode() }, token), 400, 'SESSION_INVALID');
    assert.equal(await User.countDocuments({ twoFactorEnabled: true }), 0);
  });

  it('can’t be done through the profile', async () => {
    await createUser();
    const token = await signedInToken();
    const res = await request(app)
      .put('/api/v1/users/profile')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Test Shopper', email: EMAIL, phone: '', twoFactorEnabled: true });
    refused(res, 400, 'VALIDATION_ERROR');
  });
});

describe('turning it off', () => {
  const protectedToken = async () => {
    const { challengeToken, code } = await challenge();
    return (await post('verify', { challengeToken, code })).body.data.accessToken as string;
  };

  it('takes the password, and ends sign-ins waiting for a code', async () => {
    await protectedUser();
    const token = await protectedToken();
    const waiting = await challenge();
    refused(await patch('disable', { currentPassword: 'Wrong1234' }, token), 400, 'VALIDATION_ERROR');
    assert.equal((await User.findOne())!.twoFactorEnabled, true);

    const off = await patch('disable', { currentPassword: PASSWORD }, token);
    assert.equal(off.status, 200, JSON.stringify(off.body));
    assert.equal(off.body.user.twoFactorEnabled, false);
    assert.equal(await TwoFactorChallenge.countDocuments(), 0);
    assert.equal(await EmailJob.countDocuments({ key: /two_factor_disabled/ }), 1);
    refused(await post('verify', { challengeToken: waiting.challengeToken, code: waiting.code }), 400, 'SESSION_INVALID');
    assert.equal((await login()).status, 200);
    refused(await patch('disable', { currentPassword: PASSWORD }, token), 409, 'TWO_FACTOR_NOT_ENABLED');
  });

  it('is refused without a session, and only ever touches the signed-in account', async () => {
    const user = await protectedUser();
    refused(await patch('disable', { currentPassword: PASSWORD }), 401, 'NO_TOKEN');
    await User.create({ name: 'Other One', email: 'other@example.com', password: PASSWORD });
    const other = (await login({ email: 'other@example.com' })).body.data.accessToken;
    refused(await patch('disable', { currentPassword: PASSWORD, userId: user._id }, other), 400, 'VALIDATION_ERROR');
    refused(await patch('disable', { currentPassword: PASSWORD }, other), 409, 'TWO_FACTOR_NOT_ENABLED');
    assert.equal((await User.findById(user._id))!.twoFactorEnabled, true);
  });

  it('is needed before the email address can change', async () => {
    await protectedUser();
    const token = await protectedToken();
    const save = (email: string) =>
      request(app).put('/api/v1/users/profile').set('Authorization', `Bearer ${token}`).send({ name: 'New Name', email, phone: '' });
    const res = await save('thief@example.com');
    refused(res, 409, 'CONFLICT');
    assert.ok(res.body.errors.email);
    assert.equal((await save(EMAIL)).status, 200);
  });
});

describe('a new password', () => {
  it('ends sign-ins waiting for a code and leaves two-step sign-in on', async () => {
    await protectedUser();
    const waiting = await challenge();
    await request(app).post('/api/v1/auth/forgot-password').send({ email: EMAIL });
    const resetCode = /code is: (\d{6})/.exec(outbox.at(-1)!.text)![1];
    const { resetToken } = (await request(app).post('/api/v1/auth/verify-reset-code').send({ email: EMAIL, code: resetCode })).body.data;
    const reset = await request(app)
      .post('/api/v1/auth/reset-password')
      .send({ resetToken, newPassword: 'Better1234', confirmPassword: 'Better1234' });
    assert.equal(reset.status, 200);
    refused(await post('verify', { challengeToken: waiting.challengeToken, code: waiting.code }), 400, 'SESSION_INVALID');
    assert.equal((await login({ password: 'Better1234' })).status, 202);
  });

  it('set by the server’s operator turns it off for the admin', async () => {
    await protectedUser({ role: 'admin' });
    Object.assign(process.env, { ADMIN_EMAIL: EMAIL, ADMIN_PASSWORD: 'Operator123' });
    try {
      assert.equal((await ensureAdminAccount()).status, 'exists');
      assert.equal((await User.findOne())!.twoFactorEnabled, true);
      assert.equal((await ensureAdminAccount({ resetPassword: true })).status, 'password-reset');
      assert.equal((await login({ password: 'Operator123', loginAs: 'admin' })).status, 200);
    } finally {
      delete process.env.ADMIN_EMAIL;
      delete process.env.ADMIN_PASSWORD;
    }
  });
});

describe('limits and clean-up', () => {
  it('too many requests answer 429', async () => {
    await createUser();
    const token = await signedInToken();
    const challengeToken = 'A'.repeat(43);
    const calls = {
      TWO_FACTOR_VERIFY_RATE_LIMIT: () => post('verify', { challengeToken, code: '123456' }),
      TWO_FACTOR_RESEND_RATE_LIMIT: () => post('resend', { challengeToken }),
      TWO_FACTOR_SETTINGS_RATE_LIMIT: () => patch('disable', { currentPassword: 'Wrong1234' }, token),
    };
    for (const [name, call] of Object.entries(calls)) {
      await call();
      process.env[name] = '1';
      const res = await call();
      process.env[name] = '100000';
      refused(res, 429, 'RATE_LIMITED');
      assert.ok(res.body.retryAfter > 0);
    }
  });

  it('old rows delete themselves', async () => {
    const indexes = await TwoFactorChallenge.collection.indexes();
    assert.equal(indexes.find((i) => i.key.expiresAt)?.expireAfterSeconds, 0);
    assert.ok(indexes.find((i) => i.key.tokenHash)?.unique);
    assert.ok(indexes.find((i) => i.key.user && i.key.purpose)?.unique);
    await protectedUser();
    await challenge();
    const { expiresAt } = (await TwoFactorChallenge.findOne())!;
    assert.ok(expiresAt.getTime() < Date.now() + 25 * 60 * MINUTE);
  });
});
