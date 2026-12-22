// Authentication lifecycle tests: access tokens, rotating refresh-token cookies, reuse
// detection, sessions and sign-out.
//
//   npm test
//
// Runs against an in-memory MongoDB (mongodb-memory-server), never the database in .env, and
// with the mailer replaced by a stub that records the emails instead of sending them.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

// ---------- Environment (before the app is imported) ----------

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.REFRESH_TOKEN_EXPIRES_IN = '7d';
for (const name of ['LOGIN_RATE_LIMIT', 'REFRESH_RATE_LIMIT', 'REGISTER_RATE_LIMIT', 'OTP_VERIFY_RATE_LIMIT']) {
  process.env[name] = '100000';
}
for (const name of ['CLIENT_URL', 'COOKIE_SAME_SITE', 'COOKIE_SECURE', 'REFRESH_REUSE_GRACE_SECONDS', 'JWT_SECRET']) {
  delete process.env[name];
}

interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}
const outbox: Mail[] = [];
mock.module(new URL('../src/config/mailer.ts', import.meta.url).href, {
  namedExports: {
    sendMail: async (mail: Mail) => {
      // Every first sign-in causes one, in the background: see devices.test.ts.
      if (!/New Device Sign-in/.test(mail.subject)) outbox.push(mail);
    },
    isMailConfigured: () => true,
    verifyMailer: async () => true,
  },
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: RefreshToken } = await import('../src/models/RefreshToken.ts');
const { ensureAdminAccount } = await import('../src/services/adminAccount.ts');
const { default: PendingRegistration } = await import('../src/models/PendingRegistration.ts');

// ---------- Helpers ----------

const XHR = { 'X-Requested-With': 'XMLHttpRequest' };
const PASSWORD = 'Secret123';

type Res = request.Response;

const setCookies = (res: Res): string[] => {
  const raw = res.headers['set-cookie'] as unknown;
  return Array.isArray(raw) ? raw : raw ? [String(raw)] : [];
};

/** The Set-Cookie header for the refresh cookie, or undefined. */
const refreshSetCookie = (res: Res) => setCookies(res).find((c) => c.startsWith('ss_refresh='));

/** "ss_refresh=<value>" ready for a Cookie header, from a response that set it. */
const cookieFrom = (res: Res) => {
  const header = refreshSetCookie(res);
  assert.ok(header, 'expected the refresh cookie to be set');
  return header.split(';')[0];
};

const tokenValue = (cookie: string) => cookie.slice('ss_refresh='.length);

const createUser = (email = 'shopper@example.com', extra: Record<string, unknown> = {}) =>
  User.create({ name: 'Test Shopper', email, password: PASSWORD, isEmailVerified: true, ...extra });

const login = async (email = 'shopper@example.com', { remember, userAgent }: { remember?: boolean; userAgent?: string } = {}) => {
  const req = request(app).post('/api/v1/auth/login');
  if (userAgent) req.set('User-Agent', userAgent);
  const res = await req.send({ email, password: PASSWORD, ...(remember !== undefined && { remember }) });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { res, cookie: cookieFrom(res), accessToken: res.body.data.accessToken as string };
};

const refresh = (cookie?: string, headers: Record<string, string> = XHR) => {
  const req = request(app).post('/api/v1/auth/refresh').set(headers);
  if (cookie) req.set('Cookie', cookie);
  return req.send();
};

const me = (accessToken: string) => request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${accessToken}`);

/** Runs `fn` with some environment variables changed, then puts them back. */
const withEnv = async (vars: Record<string, string | undefined>, fn: () => Promise<void>) => {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  for (const [k, v] of Object.entries(vars)) if (v === undefined) delete process.env[k];
  try {
    await fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
};

// ---------- Setup ----------

let mongo: MongoMemoryServer;

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([User.init(), RefreshToken.init(), PendingRegistration.init()]);
});

after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

beforeEach(async () => {
  outbox.length = 0;
  await Promise.all([User.deleteMany({}), RefreshToken.deleteMany({}), PendingRegistration.deleteMany({})]);
});

// ---------- Registration ----------

describe('registration', () => {
  const form = {
    name: 'New Shopper',
    email: 'new@example.com',
    password: PASSWORD,
    confirmPassword: PASSWORD,
    accountType: 'buyer',
  };

  it('1. creates the account after the emailed code and starts a session', async () => {
    const reg = await request(app).post('/api/v1/auth/register').send(form);
    assert.equal(reg.status, 202, JSON.stringify(reg.body));
    const otp = /\b(\d{6})\b/.exec(outbox.at(-1)!.subject)?.[1];
    assert.ok(otp, 'a 6-digit code was emailed');

    const res = await request(app)
      .post('/api/v1/auth/verify-otp')
      .send({ email: form.email, ticket: reg.body.verification.ticket, otp });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.data.user.email, form.email);
    assert.equal(typeof res.body.data.accessToken, 'string');

    const cookie = cookieFrom(res);
    assert.ok(!JSON.stringify(res.body).includes(tokenValue(cookie)), 'refresh token never in the body');
    assert.equal((await me(res.body.data.accessToken)).status, 200);

    const stored = await User.findOne({ email: form.email }).select('+password').lean();
    assert.ok(stored?.password && stored.password !== PASSWORD && String(stored.password).startsWith('$2'), 'bcrypt hash');
    const token = await RefreshToken.findOne({}).lean();
    assert.equal(token?.tokenHash, crypto.createHash('sha256').update(tokenValue(cookie)).digest('hex'), 'only the hash is stored');
  });

  it('2. never creates a second account for a registered email (and does not reveal it)', async () => {
    await createUser(form.email);
    const res = await request(app).post('/api/v1/auth/register').send(form);
    assert.equal(res.status, 202, 'same reply as a new email');
    assert.match(outbox.at(-1)!.subject, /already have/i, 'the owner is told instead');
    assert.equal(refreshSetCookie(res), undefined);
    assert.equal(await User.countDocuments({ email: form.email }), 1);
  });
});

// ---------- Login ----------

describe('login', () => {
  it('3. returns an access token and user, and sets the refresh cookie', async () => {
    await createUser();
    const { res, cookie } = await login();
    assert.equal(res.body.success, true);
    assert.equal(res.body.message, 'Login successful');
    assert.deepEqual(Object.keys(res.body.data).sort(), ['accessToken', 'user']);
    assert.equal(res.body.data.user.email, 'shopper@example.com');
    assert.equal(res.body.data.user.role, 'customer');
    assert.equal(res.body.token, undefined, 'no long-lived token any more');
    assert.ok(!JSON.stringify(res.body).includes(tokenValue(cookie)));
    assert.equal(res.headers['cache-control'], 'no-store');

    const payload = jwt.decode(res.body.data.accessToken) as jwt.JwtPayload;
    assert.equal(payload.exp! - payload.iat!, 15 * 60, '15-minute access token');
    assert.equal(typeof payload.sid, 'string');
  });

  it('4. rejects a wrong password with the same message as an unknown email', async () => {
    await createUser();
    const wrong = await request(app).post('/api/v1/auth/login').send({ email: 'shopper@example.com', password: 'Wrong1234' });
    const unknown = await request(app).post('/api/v1/auth/login').send({ email: 'nobody@example.com', password: 'Wrong1234' });
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.equal(wrong.body.message, unknown.body.message);
    assert.equal(refreshSetCookie(wrong), undefined);
    assert.equal(await RefreshToken.countDocuments(), 0);
  });

  it('5. rejects missing credentials', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({});
    assert.equal(res.status, 400);
    assert.ok(res.body.errors.email && res.body.errors.password);
  });
});

// ---------- Admin account and "Sign in as admin" ----------

describe('admin sign-in', () => {
  const ADMIN = { ADMIN_EMAIL: 'Boss@Example.com', ADMIN_PASSWORD: 'AdminPass1@', ADMIN_NAME: undefined };
  const signIn = (email: string, password: string) =>
    request(app).post('/api/v1/auth/login').send({ email, password, loginAs: 'admin' });

  it('creates the admin from the environment once, and lets it use the admin API', async () => {
    await withEnv(ADMIN, async () => {
      assert.equal((await ensureAdminAccount()).status, 'created');
      assert.equal((await ensureAdminAccount()).status, 'exists');
    });
    assert.equal(await User.countDocuments(), 1);
    const stored = await User.findOne({ email: 'boss@example.com' }).select('+password').lean();
    assert.ok(String(stored?.password).startsWith('$2'), 'bcrypt hash');

    const res = await signIn('boss@example.com', 'AdminPass1@');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.user.role, 'admin');
    const stats = await request(app).get('/api/v1/admin/dashboard/stats').set('Authorization', `Bearer ${res.body.data.accessToken}`);
    assert.equal(stats.status, 200);
  });

  it('refuses customers and sellers without starting a session', async () => {
    await createUser();
    const res = await signIn('shopper@example.com', PASSWORD);
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'NOT_ADMIN');
    assert.equal(refreshSetCookie(res), undefined);
    assert.equal(await RefreshToken.countDocuments(), 0);
    assert.equal((await signIn('shopper@example.com', 'Wrong1234')).status, 401, 'a wrong password says nothing about the account');
  });

  it('keeps a changed password on restart, and resets it only when asked', async () => {
    await withEnv(ADMIN, () => ensureAdminAccount().then(() => {}));
    await withEnv({ ...ADMIN, ADMIN_PASSWORD: 'Another1@' }, async () => {
      await ensureAdminAccount();
      assert.equal((await signIn('boss@example.com', 'AdminPass1@')).status, 200);
      assert.equal((await ensureAdminAccount({ resetPassword: true })).status, 'password-reset');
    });
    assert.equal((await signIn('boss@example.com', 'AdminPass1@')).status, 401);
    assert.equal((await signIn('boss@example.com', 'Another1@')).status, 200);
  });

  it('never promotes an existing customer, and skips missing or weak settings', async () => {
    await createUser('boss@example.com');
    await withEnv(ADMIN, async () => assert.equal((await ensureAdminAccount()).status, 'not-admin'));
    await withEnv({ ...ADMIN, ADMIN_PASSWORD: 'weak' }, async () => assert.equal((await ensureAdminAccount()).status, 'invalid'));
    await withEnv({ ...ADMIN, ADMIN_EMAIL: undefined }, async () => assert.equal((await ensureAdminAccount()).status, 'not-configured'));
    assert.equal((await User.findOne({ email: 'boss@example.com' }))?.role, 'customer');
  });
});

// ---------- Access tokens ----------

describe('access tokens', () => {
  it('6. accepts a valid token and rejects a tampered one', async () => {
    await createUser();
    const { accessToken } = await login();
    const ok = await me(accessToken);
    assert.equal(ok.status, 200);
    assert.equal(ok.body.user.email, 'shopper@example.com');

    const [h, p, s] = accessToken.split('.');
    const tampered = `${h}.${p}.${s.slice(0, -2)}${s.endsWith('AA') ? 'BB' : 'AA'}`;
    const bad = await me(tampered);
    assert.equal(bad.status, 401);
    assert.equal(bad.body.code, 'TOKEN_INVALID');
  });

  it('7. reports an expired token as TOKEN_EXPIRED (so the client refreshes)', async () => {
    const user = await createUser();
    const { accessToken } = await login();
    const { sid } = jwt.decode(accessToken) as jwt.JwtPayload;
    const now = Math.floor(Date.now() / 1000);
    const expired = jwt.sign(
      { sid, role: 'customer', typ: 'access', iat: now - 1000, exp: now - 100 },
      process.env.JWT_ACCESS_SECRET!,
      { subject: user._id.toString(), issuer: 'shopsphere-api' },
    );
    const res = await me(expired);
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'TOKEN_EXPIRED');
  });

  it('15. blocks protected routes without a token, and keeps role checks', async () => {
    const none = await request(app).get('/api/v1/users/profile');
    assert.equal(none.status, 401);
    assert.equal(none.body.code, 'NO_TOKEN');

    await createUser();
    const { accessToken } = await login();
    const admin = await request(app).get('/api/v1/admin/dashboard/stats').set('Authorization', `Bearer ${accessToken}`);
    assert.equal(admin.status, 403, 'a customer is not an admin');
  });

  it('rejects an old-style token without a session id', async () => {
    const user = await createUser();
    const legacy = jwt.sign({}, process.env.JWT_ACCESS_SECRET!, { subject: user._id.toString(), expiresIn: '7d' });
    assert.equal((await me(legacy)).status, 401);
  });
});

// ---------- Refresh ----------

describe('refresh token rotation', () => {
  it('8. issues a new access token and a new refresh token, retiring the old one', async () => {
    await createUser();
    const first = await login();
    const res = await refresh(first.cookie);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.message, 'Access token refreshed');
    assert.deepEqual(Object.keys(res.body.data), ['accessToken']);

    const next = cookieFrom(res);
    assert.notEqual(next, first.cookie);
    assert.ok(!JSON.stringify(res.body).includes(tokenValue(next)));
    assert.equal((await me(res.body.data.accessToken)).status, 200);

    const hash = (c: string) => crypto.createHash('sha256').update(tokenValue(c)).digest('hex');
    const old = await RefreshToken.findOne({ tokenHash: hash(first.cookie) }).lean();
    const fresh = await RefreshToken.findOne({ tokenHash: hash(next) }).lean();
    assert.ok(old?.rotatedAt, 'old token marked as used');
    assert.equal(String(old?.replacedBy), String(fresh?._id), 'rotation chain recorded');
    assert.equal(fresh?.family, old?.family, 'same session');
  });

  it('9. detects reuse of a rotated token and revokes the whole session', async () => {
    await withEnv({ REFRESH_REUSE_GRACE_SECONDS: '0' }, async () => {
      await createUser();
      const { cookie: a } = await login();
      const rotated = await refresh(a);
      const b = cookieFrom(rotated);

      const reuse = await refresh(a);
      assert.equal(reuse.status, 401);
      assert.equal(reuse.body.code, 'REFRESH_TOKEN_REUSED');
      assert.match(refreshSetCookie(reuse) ?? '', /Expires=Thu, 01 Jan 1970/, 'cookie cleared');

      const afterReuse = await refresh(b);
      assert.equal(afterReuse.status, 401, 'the newer token died with the session');
      assert.equal(afterReuse.body.code, 'SESSION_REVOKED');
      const access = await me(rotated.body.data.accessToken);
      assert.equal(access.body.code, 'SESSION_REVOKED', 'access tokens of the session stop at once');
    });
  });

  it('10. rejects missing, malformed and unknown refresh tokens', async () => {
    const missing = await refresh();
    assert.equal(missing.status, 401);
    assert.equal(missing.body.code, 'REFRESH_TOKEN_MISSING');

    assert.equal((await refresh('ss_refresh=not-a-token')).body.code, 'REFRESH_TOKEN_MISSING');

    const unknown = await refresh(`ss_refresh=${crypto.randomBytes(48).toString('base64url')}`);
    assert.equal(unknown.status, 401);
    assert.equal(unknown.body.code, 'REFRESH_TOKEN_INVALID');
  });

  it('11. rejects an expired refresh token', async () => {
    await createUser();
    const { cookie } = await login();
    await RefreshToken.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const res = await refresh(cookie);
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'REFRESH_TOKEN_EXPIRED');
  });

  it('14. handles simultaneous refreshes with one cookie without signing the user out', async () => {
    await createUser();
    const { cookie } = await login();
    const results = await Promise.all(Array.from({ length: 5 }, () => refresh(cookie)));
    assert.deepEqual(results.map((r) => r.status), [200, 200, 200, 200, 200]);
    assert.equal(results.filter((r) => refreshSetCookie(r)).length, 1, 'exactly one rotation');
    assert.equal(await RefreshToken.countDocuments({ rotatedAt: null, revokedAt: null }), 1, 'one live token');
    assert.equal(await RefreshToken.countDocuments({ revokedAt: { $ne: null } }), 0, 'nothing revoked');
    for (const r of results) assert.equal((await me(r.body.data.accessToken)).status, 200);
  });

  it('refuses to refresh for a deactivated account', async () => {
    const user = await createUser();
    const { cookie } = await login();
    await User.updateOne({ _id: user._id }, { $set: { isActive: false } });
    const res = await refresh(cookie);
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'ACCOUNT_DISABLED');
  });
});

// ---------- Logout and sessions ----------

describe('logout and sessions', () => {
  it('12. revokes the session even without an access token, and clears the cookie', async () => {
    await createUser();
    const { cookie, accessToken } = await login();
    const res = await request(app).post('/api/v1/auth/logout').set(XHR).set('Cookie', cookie).send();
    assert.equal(res.status, 200);
    assert.match(refreshSetCookie(res) ?? '', /ss_refresh=;.*Expires=Thu, 01 Jan 1970/);

    assert.equal((await refresh(cookie)).body.code, 'SESSION_REVOKED', 'the token cannot be reused');
    assert.equal((await me(accessToken)).body.code, 'SESSION_REVOKED');
  });

  it('13. signs out every device', async () => {
    await createUser();
    const laptop = await login();
    const phone = await login();
    const res = await request(app).post('/api/v1/auth/logout-all').set('Authorization', `Bearer ${laptop.accessToken}`).send();
    assert.equal(res.status, 200);
    assert.equal(res.body.data.sessionsRevoked, 2);
    assert.equal((await refresh(laptop.cookie)).status, 401);
    assert.equal((await refresh(phone.cookie)).status, 401);
    assert.equal((await me(phone.accessToken)).status, 401);
  });

  it('lists sessions and signs out a single other device', async () => {
    await createUser();
    await createUser('other@example.com');
    const laptop = await login('shopper@example.com', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140.0 Safari/537.36' });
    const phone = await login('shopper@example.com', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1' });
    const stranger = await login('other@example.com');
    const auth = { Authorization: `Bearer ${laptop.accessToken}` };

    const list = await request(app).get('/api/v1/auth/sessions').set(auth);
    assert.equal(list.status, 200);
    const sessions = list.body.data.sessions as { id: string; current: boolean; device: { browser: string; os: string; type: string } }[];
    assert.equal(sessions.length, 2, "only the user's own sessions");
    const current = sessions.find((s) => s.current)!;
    assert.deepEqual(current.device, { browser: 'Chrome', os: 'Windows', type: 'desktop' });
    const other = sessions.find((s) => !s.current)!;
    assert.deepEqual(other.device, { browser: 'Safari', os: 'iOS', type: 'mobile' });

    const strangerSid = (jwt.decode(stranger.accessToken) as jwt.JwtPayload).sid;
    assert.equal((await request(app).delete(`/api/v1/auth/sessions/${strangerSid}`).set(auth)).status, 404, "can't touch another user's session");
    assert.equal((await request(app).delete(`/api/v1/auth/sessions/${crypto.randomUUID()}`).set(auth)).status, 404);

    const revoke = await request(app).delete(`/api/v1/auth/sessions/${other.id}`).set(auth);
    assert.equal(revoke.status, 200);
    assert.equal(revoke.body.data.current, false);
    assert.equal((await refresh(phone.cookie)).status, 401);
    assert.equal((await me(laptop.accessToken)).status, 200, 'this device stays signed in');
    assert.equal((await refresh(stranger.cookie)).status, 200, 'other users unaffected');
  });

  it('signs out the other devices when the password changes', async () => {
    await createUser();
    const here = await login();
    const elsewhere = await login();
    const res = await request(app)
      .put('/api/v1/users/change-password')
      .set('Authorization', `Bearer ${here.accessToken}`)
      .send({ currentPassword: PASSWORD, newPassword: 'NewSecret456', confirmPassword: 'NewSecret456' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.signedOutSessions, 1);
    assert.equal((await refresh(elsewhere.cookie)).status, 401);
    assert.equal((await refresh(here.cookie)).status, 200);
  });
});

// ---------- Cookie, CSRF and CORS ----------

describe('cookie and request security', () => {
  it('16. sets a hardened cookie (development defaults)', async () => {
    await createUser();
    const { res } = await login();
    const header = refreshSetCookie(res)!;
    assert.match(header, /; HttpOnly/);
    assert.match(header, /; Path=\/api\/v1\/auth/);
    assert.match(header, /; SameSite=Lax/);
    assert.doesNotMatch(header, /; Secure/, 'plain http works locally');
    const maxAge = Number(/Max-Age=(\d+)/.exec(header)?.[1]);
    assert.ok(Math.abs(maxAge - 7 * 86_400) < 5, '7 days');
  });

  it('16. is Secure and SameSite=None in a cross-site production setup', async () => {
    await createUser();
    await withEnv({ NODE_ENV: 'production', COOKIE_SAME_SITE: 'none', CLIENT_URL: 'https://shop.example.com' }, async () => {
      const { res } = await login();
      const header = refreshSetCookie(res)!;
      assert.match(header, /; Secure/);
      assert.match(header, /; SameSite=None/);
      assert.match(header, /; HttpOnly/);
    });
  });

  it('16. uses a browser-session cookie when "Keep me signed in" is off', async () => {
    await createUser();
    const { res, cookie } = await login('shopper@example.com', { remember: false });
    assert.doesNotMatch(refreshSetCookie(res)!, /Max-Age|Expires/);
    const next = await refresh(cookie);
    assert.doesNotMatch(refreshSetCookie(next)!, /Max-Age|Expires/, 'stays a session cookie after rotation');
  });

  it('blocks cookie requests without the CSRF header or from a foreign origin', async () => {
    await createUser();
    const { cookie } = await login();
    const noHeader = await refresh(cookie, {});
    assert.equal(noHeader.status, 403);
    assert.equal(noHeader.body.code, 'CSRF_REJECTED');

    const evil = await refresh(cookie, { ...XHR, Origin: 'https://evil.example' });
    assert.equal(evil.status, 403);

    const logout = await request(app).post('/api/v1/auth/logout').set('Cookie', cookie).send();
    assert.equal(logout.status, 403, 'logout is guarded too');

    const local = await refresh(cookie, { ...XHR, Origin: 'http://localhost:5173' });
    assert.equal(local.status, 200, 'the local frontend is trusted in development');
  });

  it('allows credentialed CORS only for trusted origins', async () => {
    await withEnv({ CLIENT_URL: 'https://shop.example.com' }, async () => {
      const preflight = (origin: string) =>
        request(app)
          .options('/api/v1/auth/refresh')
          .set('Origin', origin)
          .set('Access-Control-Request-Method', 'POST')
          .set('Access-Control-Request-Headers', 'x-requested-with,content-type');

      const ok = await preflight('https://shop.example.com');
      assert.equal(ok.headers['access-control-allow-origin'], 'https://shop.example.com');
      assert.equal(ok.headers['access-control-allow-credentials'], 'true');

      const evil = await preflight('https://evil.example');
      assert.equal(evil.headers['access-control-allow-origin'], undefined);
      assert.equal(evil.headers['access-control-allow-credentials'], undefined);
    });
  });
});
