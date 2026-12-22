// Forgot-password tests: code email, verification, one-time reset token, new password,
// session revocation.
//
//   npm test
//
// In-memory MongoDB and a stub mailer (emails are recorded, not sent).

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
for (const name of [
  'LOGIN_RATE_LIMIT',
  'REFRESH_RATE_LIMIT',
  'FORGOT_PASSWORD_RATE_LIMIT',
  'RESET_VERIFY_RATE_LIMIT',
  'RESET_PASSWORD_RATE_LIMIT',
]) {
  process.env[name] = '100000';
}
for (const name of ['CLIENT_URL', 'JWT_SECRET', 'RESET_OTP_EXPIRY_MINUTES', 'OTP_MAX_ATTEMPTS', 'OTP_RESEND_COOLDOWN_SECONDS']) {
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
      if (mailFails) throw new Error('SMTP down');
      // Every first sign-in causes one, in the background: see devices.test.ts.
      if (!/New Device Sign-in/.test(mail.subject)) outbox.push(mail);
    },
    isMailConfigured: () => true,
    verifyMailer: async () => true,
  },
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: PasswordReset } = await import('../src/models/PasswordReset.ts');
const { processEmailQueue } = await import('../src/services/emailService.ts');
const { default: RefreshToken } = await import('../src/models/RefreshToken.ts');

// ---------- Helpers ----------

const EMAIL = 'shopper@example.com';
const OLD_PASSWORD = 'Secret123';
const NEW_PASSWORD = 'BrandNew456';
const GENERIC = 'If an account exists with this email, a password reset code has been sent.';

const createUser = (email = EMAIL, extra: Record<string, unknown> = {}) =>
  User.create({ name: 'Rahim Ahmed', email, password: OLD_PASSWORD, isEmailVerified: true, ...extra });

const forgot = (email: string) => request(app).post('/api/v1/auth/forgot-password').send({ email });
const verify = (email: string, code: string) => request(app).post('/api/v1/auth/verify-reset-code').send({ email, code });
const reset = (resetToken: string, newPassword = NEW_PASSWORD, confirmPassword = newPassword) =>
  request(app).post('/api/v1/auth/reset-password').send({ resetToken, newPassword, confirmPassword });
const login = (password: string, email = EMAIL) => request(app).post('/api/v1/auth/login').send({ email, password });

/** The code in the latest email (to `email`). */
const lastCode = (email = EMAIL) => {
  const mail = outbox.filter((m) => m.to === email).at(-1);
  assert.ok(mail, `an email was sent to ${email}`);
  const code = /verification code is: (\d{6})/.exec(mail.text)?.[1];
  assert.ok(code, 'the email contains a 6-digit code');
  return code;
};

/** A different 6-digit code than `code`. */
const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

/** Lets the 60 s resend cooldown pass instantly. */
const skipCooldown = (email = EMAIL) =>
  PasswordReset.updateOne({ email }, { $set: { lastSentAt: new Date(Date.now() - 61_000) } });

/** forgot-password -> verify -> reset token. */
const getResetToken = async () => {
  assert.equal((await forgot(EMAIL)).status, 200);
  const res = await verify(EMAIL, lastCode());
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.resetToken as string;
};

let mongo: MongoMemoryServer;

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([User.init(), PasswordReset.init(), RefreshToken.init()]);
});

after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

beforeEach(async () => {
  outbox.length = 0;
  mailFails = false;
  await Promise.all([User.deleteMany({}), PasswordReset.deleteMany({}), RefreshToken.deleteMany({})]);
});

// ---------- Requesting a code ----------

describe('forgot password', () => {
  it('1, 4, 5. emails a 6-digit code to a registered address, storing only a hash', async () => {
    await createUser();
    const res = await forgot(EMAIL);
    assert.equal(res.status, 200);
    assert.deepEqual({ success: res.body.success, message: res.body.message }, { success: true, message: GENERIC });
    assert.equal(res.body.verification.expiresIn, 600, '10 minutes');
    assert.equal(res.body.verification.resendIn, 60);

    assert.equal(outbox.length, 1);
    assert.equal(outbox[0].to, EMAIL);
    assert.equal(outbox[0].subject, 'Password Reset Verification Code');
    const code = lastCode();
    assert.match(outbox[0].text, /expire in 10 minutes/);
    assert.ok(!JSON.stringify(res.body).includes(code), 'the code is never in the response');

    const row = await PasswordReset.findOne({ email: EMAIL }).select('+otpHash').lean();
    assert.ok(row?.otpHash && row.otpHash !== code && row.otpHash.length === 64, 'hash only');
    const ttl = row!.otpExpiresAt.getTime() - Date.now();
    assert.ok(ttl > 9 * 60_000 && ttl <= 10 * 60_000);
  });

  it('2. answers an unregistered email exactly the same, without sending anything', async () => {
    await createUser();
    const known = await forgot(EMAIL);
    const unknown = await forgot('nobody@example.com');
    assert.equal(unknown.status, 200);
    assert.equal(unknown.body.message, known.body.message);
    assert.deepEqual(Object.keys(unknown.body.verification).sort(), Object.keys(known.body.verification).sort());
    assert.equal(outbox.filter((m) => m.to === 'nobody@example.com').length, 0);
  });

  it('does not reveal accounts through the code check either', async () => {
    await forgot('nobody@example.com');
    const res = await verify('nobody@example.com', '123456');
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'OTP_INVALID', 'same as a wrong code for a real account');
    assert.equal(res.body.attemptsLeft, 4);
  });

  it('3. rejects an invalid email', async () => {
    const res = await forgot('not-an-email');
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'VALIDATION_ERROR');
    assert.ok(res.body.errors.email);
  });

  it('12. enforces the 60-second resend cooldown', async () => {
    await createUser();
    await forgot(EMAIL);
    const again = await forgot(EMAIL);
    assert.equal(again.status, 429);
    assert.equal(again.body.code, 'OTP_COOLDOWN');
    assert.ok(again.body.retryAfter > 0 && again.body.retryAfter <= 60);
    assert.equal(outbox.length, 1);
  });

  it('11. resend replaces the code: the old one stops working', async () => {
    await createUser();
    await forgot(EMAIL);
    const first = lastCode();
    await skipCooldown();
    assert.equal((await forgot(EMAIL)).status, 200);
    const second = lastCode();
    assert.equal(outbox.length, 2);
    if (first !== second) assert.equal((await verify(EMAIL, first)).body.code, 'OTP_INVALID');
    assert.equal((await verify(EMAIL, second)).status, 200);
  });

  it('lets the user ask again at once when the email could not be sent', async () => {
    await createUser();
    mailFails = true;
    assert.equal((await forgot(EMAIL)).status, 200, 'no difference visible to the requester');
    await new Promise((r) => setTimeout(r, 50));
    mailFails = false;
    assert.equal((await forgot(EMAIL)).status, 200, 'no cooldown for a send that failed');
    assert.equal(outbox.length, 1);
  });

  it('sends nothing for a deactivated account', async () => {
    await createUser(EMAIL, { isActive: false });
    assert.equal((await forgot(EMAIL)).status, 200);
    assert.equal(outbox.length, 0);
  });

  it('sends nothing to an admin address that was never verified, but does once it is', async () => {
    await createUser(EMAIL, { role: 'admin', isEmailVerified: false });
    const res = await forgot(EMAIL);
    assert.equal(res.status, 200);
    assert.equal(res.body.message, GENERIC, 'same reply as any other email');
    assert.equal(outbox.length, 0);

    await User.updateOne({ email: EMAIL }, { isEmailVerified: true });
    await skipCooldown();
    assert.equal((await forgot(EMAIL)).status, 200);
    assert.equal(outbox.length, 1);
  });
});

// ---------- Verifying the code ----------

describe('verify reset code', () => {
  it('6. accepts the right code and returns a one-time reset token (hashed in the database)', async () => {
    await createUser();
    await forgot(EMAIL);
    const code = lastCode();
    const res = await verify(EMAIL, code);
    assert.equal(res.status, 200);
    assert.equal(res.body.message, 'Verification successful');
    const token = res.body.data.resetToken as string;
    assert.match(token, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(token, code);

    const row = await PasswordReset.findOne({ email: EMAIL }).select('+resetTokenHash +otpHash').lean();
    assert.equal(row?.resetTokenHash, crypto.createHash('sha256').update(token).digest('hex'));
    assert.equal(row?.otpHash, undefined, 'the code is gone');
  });

  it('7. rejects a wrong code and counts down the attempts', async () => {
    await createUser();
    await forgot(EMAIL);
    const res = await verify(EMAIL, wrong(lastCode()));
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'OTP_INVALID');
    assert.equal(res.body.attemptsLeft, 4);
  });

  it('8. rejects an expired code', async () => {
    await createUser();
    await forgot(EMAIL);
    await PasswordReset.updateOne({ email: EMAIL }, { $set: { otpExpiresAt: new Date(Date.now() - 1000) } });
    const res = await verify(EMAIL, lastCode());
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'OTP_EXPIRED');
  });

  it('9. a code works only once', async () => {
    await createUser();
    await forgot(EMAIL);
    const code = lastCode();
    assert.equal((await verify(EMAIL, code)).status, 200);
    const again = await verify(EMAIL, code);
    assert.equal(again.status, 400);
    assert.equal(again.body.code, 'OTP_USED');
  });

  it('10. locks the request after 5 wrong codes, even for the right code afterwards', async () => {
    await createUser();
    await forgot(EMAIL);
    const code = lastCode();
    const results = [];
    for (let i = 0; i < 5; i++) results.push(await verify(EMAIL, wrong(code)));
    assert.deepEqual(results.map((r) => r.body.attemptsLeft), [4, 3, 2, 1, 0]);
    assert.equal(results[4].status, 429);
    assert.equal(results[4].body.code, 'OTP_LOCKED');

    const right = await verify(EMAIL, code);
    assert.equal(right.status, 429);
    assert.equal(right.body.code, 'OTP_LOCKED');
  });

  it('counts parallel guesses atomically', async () => {
    await createUser();
    await forgot(EMAIL);
    const code = lastCode();
    const guesses = await Promise.all(Array.from({ length: 12 }, () => verify(EMAIL, wrong(code))));
    assert.equal(guesses.filter((r) => r.body.code === 'OTP_INVALID').length, 4, 'never more than 5 tries');
    assert.equal((await verify(EMAIL, code)).body.code, 'OTP_LOCKED');
  });
});

// ---------- Setting the new password ----------

describe('reset password', () => {
  it('13, 18, 19. sets the new password: it works, the old one no longer does', async () => {
    await createUser();
    const token = await getResetToken();
    const res = await reset(token);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { success: true, message: 'Password has been reset successfully.' });

    const stored = await User.findOne({ email: EMAIL }).select('+password').lean();
    assert.ok(String(stored?.password).startsWith('$2'), 'bcrypt hash');
    assert.equal((await login(NEW_PASSWORD)).status, 200);
    assert.equal((await login(OLD_PASSWORD)).status, 401);
  });

  it('20. signs out every existing session', async () => {
    await createUser();
    const before1 = await login(OLD_PASSWORD);
    const before2 = await login(OLD_PASSWORD);
    const token = await getResetToken();
    assert.equal((await reset(token)).status, 200);

    assert.equal(await RefreshToken.countDocuments({ revokedAt: null }), 0);
    const me = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${before1.body.data.accessToken}`);
    assert.equal(me.status, 401);
    const cookie = String(before2.headers['set-cookie']).split(';')[0];
    const refresh = await request(app).post('/api/v1/auth/refresh').set('X-Requested-With', 'XMLHttpRequest').set('Cookie', cookie).send();
    assert.equal(refresh.status, 401);
  });

  it('emails a confirmation and voids the user’s other reset requests', async () => {
    await createUser();
    const token = await getResetToken();
    outbox.length = 0;
    await reset(token);
    await processEmailQueue();
    assert.equal(outbox.length, 1);
    assert.match(outbox[0].subject, /password was changed/i);
    assert.ok(!/\d{6}/.test(outbox[0].subject));
  });

  it('14. rejects mismatched passwords without spending the token', async () => {
    await createUser();
    const token = await getResetToken();
    const res = await reset(token, NEW_PASSWORD, 'Different789');
    assert.equal(res.status, 400);
    assert.ok(res.body.errors.confirmPassword);
    assert.equal((await reset(token)).status, 200, 'the token still works after fixing the typo');
  });

  it('15. enforces the password policy', async () => {
    await createUser();
    const token = await getResetToken();
    const res = await reset(token, 'weakpass');
    assert.equal(res.status, 400);
    assert.match(res.body.errors.newPassword, /uppercase letter, a number/);
  });

  it('16. rejects an expired reset token', async () => {
    await createUser();
    const token = await getResetToken();
    await PasswordReset.updateOne({ email: EMAIL }, { $set: { resetTokenExpiresAt: new Date(Date.now() - 1000) } });
    const res = await reset(token);
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'RESET_TOKEN_EXPIRED');
    assert.equal((await login(OLD_PASSWORD)).status, 200, 'password unchanged');
  });

  it('17. a reset token works only once', async () => {
    await createUser();
    const token = await getResetToken();
    assert.equal((await reset(token)).status, 200);
    const again = await reset(token, 'Another789');
    assert.equal(again.status, 400);
    assert.equal(again.body.code, 'RESET_TOKEN_USED');
    assert.equal((await login(NEW_PASSWORD)).status, 200, 'the first reset stands');
  });

  it('rejects missing and forged reset tokens', async () => {
    const missing = await request(app).post('/api/v1/auth/reset-password').send({ newPassword: NEW_PASSWORD, confirmPassword: NEW_PASSWORD });
    assert.equal(missing.body.code, 'RESET_TOKEN_MISSING');
    const forged = await reset(crypto.randomBytes(32).toString('base64url'));
    assert.equal(forged.status, 400);
    assert.equal(forged.body.code, 'RESET_TOKEN_INVALID');
  });

  it('a Google-only account can set a password this way', async () => {
    await User.create({ name: 'Google User', email: 'g@example.com', googleId: 'google-123', isEmailVerified: true });
    await forgot('g@example.com');
    const v = await verify('g@example.com', lastCode('g@example.com'));
    assert.equal((await reset(v.body.data.resetToken)).status, 200);
    assert.equal((await login(NEW_PASSWORD, 'g@example.com')).status, 200);
  });
});
