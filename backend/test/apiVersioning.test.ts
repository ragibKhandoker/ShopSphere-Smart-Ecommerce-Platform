// API versioning tests (docs/API_VERSIONING.md): /api/v1 for every module, the version endpoint, unsupported
// versions, the deprecated unversioned paths (same routers, same rules, deprecation headers, moving the sign-in
// cookies), saved picture URLs that never change, and the security middleware on every path.
//
//   npm test
//
// In-memory MongoDB; pictures go to a temporary folder. Every other test file calls /api/v1 too.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Router } from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

const UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'shopsphere-versioning-'));

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  OTP_SECRET: crypto.randomBytes(48).toString('hex'),
  IMAGE_STORAGE_PROVIDER: 'local',
  LOCAL_UPLOAD_DIR: UPLOAD_DIR,
  RATE_LIMIT_MAX_REQUESTS: '1000000',
  LOGIN_RATE_LIMIT: '100000',
  CATEGORY_WRITE_RATE_LIMIT: '100000',
  PROFILE_PHOTO_RATE_LIMIT: '100000',
});
for (const name of ['CLIENT_URL', 'API_LEGACY_ROUTES', 'API_LEGACY_SUNSET']) delete process.env[name];

mock.module(new URL('../src/config/mailer.ts', import.meta.url).href, {
  namedExports: { sendMail: async () => ({ accepted: [], rejected: [] }), isMailConfigured: () => true, verifyMailer: async () => true },
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { V1_MOUNTS } = await import('../src/routes/v1/index.ts');
const { API_PREFIX, API_VERSIONS, CURRENT_API_VERSION } = await import('../src/config/apiVersion.ts');

const PASSWORD = 'Secret123';
const CSRF = { 'X-Requested-With': 'XMLHttpRequest' };
let mongod: MongoMemoryServer;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
  fs.rmSync(UPLOAD_DIR, { recursive: true, force: true });
});

beforeEach(async () => {
  await User.deleteMany({});
  for (const name of ['API_LEGACY_ROUTES', 'API_LEGACY_SUNSET']) delete process.env[name];
});

const withEnv = async (vars: Record<string, string>, fn: () => Promise<void>) => {
  const saved = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try {
    await fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
};

const createUser = (email: string, extra: object = {}) =>
  User.create({ name: 'Versioned Shopper', email, password: PASSWORD, isEmailVerified: true, ...extra });

const setCookies = (res: request.Response) => ([] as string[]).concat((res.headers['set-cookie'] as unknown as string[] | undefined) ?? []);
const cookieValue = (res: request.Response, name: string) =>
  setCookies(res)
    .find((c) => c.startsWith(`${name}=`) && !/Expires=Thu, 01 Jan 1970/.test(c))
    ?.split(';')[0]
    .slice(name.length + 1);

const login = async (email: string, base = API_PREFIX, extra: object = {}) => {
  const res = await request(app).post(`${base}/auth/login`).send({ email, password: PASSWORD, ...extra });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { res, token: res.body.data.accessToken as string, refresh: cookieValue(res, 'ss_refresh')!, device: cookieValue(res, 'ss_device') };
};

const png = () => {
  const ihdr = Buffer.alloc(25);
  ihdr.writeUInt32BE(13, 0);
  ihdr.write('IHDR', 4, 'ascii');
  ihdr.writeUInt32BE(40, 8);
  ihdr.writeUInt32BE(40, 12);
  ihdr[16] = 8;
  ihdr[17] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ihdr]);
};

// ---------- Version 1 ----------

describe('version 1', () => {
  it('1. answers under /api/v1, with the API-Version header', async () => {
    const res = await request(app).get('/api/v1/products');
    assert.equal(res.status, 200);
    assert.equal(res.headers['api-version'], 'v1');
    assert.equal(res.headers.deprecation, undefined, 'the current version is not deprecated');
    assert.ok(Array.isArray(res.body.products));
  });

  it('2. mounts every module of the API under /api/v1', async () => {
    // Every route of every module, called without signing in and with made-up ids: a route that exists answers
    // anything but the catch-all "Not found: <url>".
    let checked = 0;
    for (const [mount, router] of V1_MOUNTS as [string, Router][]) {
      for (const { route } of router.stack) {
        if (!route) continue;
        const paths = (Array.isArray(route.path) ? route.path : [route.path]) as string[];
        const methods = new Set((route.stack as unknown as { method: string }[]).map((h) => h.method));
        for (const routePath of paths) {
          const url = `${API_PREFIX}${mount}${routePath}`.replace(/:[A-Za-z]+/g, 'f'.repeat(24)).replace(/\/$/, '');
          for (const method of methods) {
            const res = await (request(app) as unknown as Record<string, (u: string) => request.Test>)[method](url);
            const notMounted = res.status === 404 && res.body?.code === 'NOT_FOUND' && String(res.body.message).startsWith('Not found:');
            assert.ok(!notMounted, `${method.toUpperCase()} ${url} is not mounted`);
            checked += 1;
          }
        }
      }
    }
    assert.ok(checked > 300, `${checked} routes checked`);
  });

  it('2b. lists every route in docs/API_ENDPOINTS.md (npm run api:routes)', () => {
    const script = fileURLToPath(new URL('../src/scripts/apiRoutes.ts', import.meta.url));
    const out = execFileSync(process.execPath, [script, '--check'], { encoding: 'utf8' });
    assert.match(out, /up to date/);
  });

  it('3. GET /api/v1/version says which versions exist, and nothing about the configuration', async () => {
    const res = await request(app).get('/api/v1/version');
    assert.equal(res.status, 200);
    assert.equal(res.body.success, true);
    const data = res.body.data;
    assert.equal(data.currentVersion, 'v1');
    assert.equal(data.requestedVersion, 'v1');
    assert.equal(data.status, 'active');
    assert.equal(data.environment, 'test');
    assert.deepEqual(
      data.supportedVersions.map((v: { version: string; basePath: string }) => [v.version, v.basePath]),
      API_VERSIONS.map((v) => [v, `/api/${v}`]),
    );
    assert.deepEqual(data.legacy, { enabled: true, basePath: '/api', successorVersion: 'v1', sunsetAt: null });
    assert.doesNotMatch(JSON.stringify(res.body), /secret|mongodb|password|token/i);
    // The version's own root says the same.
    assert.deepEqual((await request(app).get('/api/v1')).body, res.body);
  });

  it('4. GET /api and the health checks stay unversioned for the host', async () => {
    const index = await request(app).get('/api');
    assert.deepEqual(index.body, { name: 'ShopSphere API', status: 'ok', currentVersion: CURRENT_API_VERSION, basePath: '/api/v1', versions: ['v1'] });
    for (const url of ['/api/health', '/api/v1/health']) {
      const res = await request(app).get(url);
      assert.equal(res.status, 200, url);
      assert.deepEqual(res.body, { status: 'ok', database: 'connected' });
    }
  });
});

// ---------- Unsupported versions and unknown resources ----------

describe('unsupported versions', () => {
  it('5. refuses versions this server does not have', async () => {
    for (const url of ['/api/v2/products', '/api/v99/products', '/api/v0', '/api/V7/auth/login', '/api/v2']) {
      const res = await request(app).post(url).send({});
      assert.equal(res.status, 404, url);
      assert.equal(res.body.success, false);
      assert.equal(res.body.code, 'UNSUPPORTED_API_VERSION', url);
      assert.equal(res.body.message, 'Unsupported API version. Use /api/v1.');
      assert.deepEqual(res.body.supportedVersions, ['v1']);
    }
  });

  it('6. calls an unknown resource of a real version "not found", not an unsupported version', async () => {
    for (const url of ['/api/v1/unknown-resource', '/api/v1/products/f/a/b/c', '/api/unknown-resource', '/api/version2', '/api/vx/products']) {
      const res = await request(app).get(url);
      assert.equal(res.status, 404, url);
      assert.equal(res.body.code, 'NOT_FOUND', url);
    }
  });

  it('7. shows no stack traces or file paths in errors', async () => {
    await withEnv({ NODE_ENV: 'production' }, async () => {
      for (const url of ['/api/v9/x', '/api/v1/nothing', '/api/v1/products/%E0%A4%A']) {
        const text = (await request(app).get(url)).text;
        assert.doesNotMatch(text, /stack|node_modules|[A-Z]:\\|\/src\//, url);
      }
    });
  });
});

// ---------- Sign-in on version 1 ----------

describe('authentication on version 1', () => {
  it('8. signs in, renews the token, reads the account and signs out under /api/v1/auth', async () => {
    await createUser('v1@example.com');
    const { res, token, refresh } = await login('v1@example.com');
    const cookie = setCookies(res).find((c) => c.startsWith('ss_refresh='))!;
    assert.match(cookie, /; Path=\/api\/v1\/auth/);
    assert.match(cookie, /; HttpOnly/);

    const me = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);
    assert.equal(me.status, 200);
    assert.equal(me.body.user?.email ?? me.body.data?.user?.email, 'v1@example.com');

    const renewed = await request(app).post('/api/v1/auth/refresh').set(CSRF).set('Cookie', `ss_refresh=${refresh}`);
    assert.equal(renewed.status, 200, JSON.stringify(renewed.body));
    assert.ok(renewed.body.data.accessToken);
    const next = cookieValue(renewed, 'ss_refresh')!;
    assert.notEqual(next, refresh, 'the refresh token rotates');

    const out = await request(app).post('/api/v1/auth/logout').set(CSRF).set('Cookie', `ss_refresh=${next}`);
    assert.equal(out.status, 200);
    const again = await request(app).post('/api/v1/auth/refresh').set(CSRF).set('Cookie', `ss_refresh=${next}`);
    assert.equal(again.status, 401);
  });

  it('9. keeps protected routes protected and roles enforced', async () => {
    assert.equal((await request(app).get('/api/v1/orders')).status, 401);
    assert.equal((await request(app).get('/api/v1/admin/messages')).status, 401);
    assert.equal((await request(app).get('/api/v1/users/profile')).status, 401);
    await createUser('shopper@example.com');
    const { token } = await login('shopper@example.com');
    const as = (url: string) => request(app).get(url).set('Authorization', `Bearer ${token}`);
    assert.equal((await as('/api/v1/users/profile')).status, 200);
    assert.equal((await as('/api/v1/cart')).status, 200);
    assert.equal((await as('/api/v1/wishlist')).status, 200);
    assert.equal((await as('/api/v1/orders/my-orders')).status, 200);
    assert.equal((await as('/api/v1/notifications')).status, 200);
    for (const url of ['/api/v1/admin/messages', '/api/v1/admin/users', '/api/v1/seller/overview', '/api/v1/admin/analytics/most-viewed']) {
      assert.equal((await as(url)).status, 403, url);
    }
  });

  it('10. refuses the cookie endpoints without the CSRF header', async () => {
    await createUser('csrf@example.com');
    const { refresh } = await login('csrf@example.com');
    const res = await request(app).post('/api/v1/auth/refresh').set('Cookie', `ss_refresh=${refresh}`);
    assert.equal(res.status, 403);
  });
});

// ---------- Uploads and saved picture URLs ----------

describe('uploads', () => {
  it('11. uploads through /api/v1 and serves the saved URL without a version, even with the old paths off', async () => {
    await createUser('admin@example.com', { role: 'admin' });
    const { token } = await login('admin@example.com');
    const res = await request(app)
      .post('/api/v1/categories')
      .set('Authorization', `Bearer ${token}`)
      .field('data', JSON.stringify({ name: 'Versioned toys' }))
      .attach('images', png(), { filename: 'pic.png', contentType: 'image/png' });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const image = res.body.category.image as string;
    assert.match(image, /^\/api\/uploads\/products\/[0-9a-f-]{36}\.png$/, 'saved URLs have no version');

    const photo = await request(app).put('/api/v1/users/profile/photo').set('Authorization', `Bearer ${token}`).set('Content-Type', 'image/png').send(png());
    assert.equal(photo.status, 200, JSON.stringify(photo.body));
    const avatar = photo.body.user.avatar as string;
    assert.match(avatar, /^\/api\/users\/[0-9a-f]{24}\/photo\?v=\d+$/);

    await withEnv({ API_LEGACY_ROUTES: 'off' }, async () => {
      for (const url of [image, avatar, avatar.replace('/api/', '/api/v1/')]) {
        const file = await request(app).get(url);
        assert.equal(file.status, 200, url);
        assert.match(String(file.headers['content-type']), /^image\/png/, url);
      }
    });
  });
});

// ---------- The old unversioned paths ----------

describe('old unversioned paths', () => {
  it('12. answer with the same routers, marked deprecated, pointing at /api/v1', async () => {
    const legacy = await request(app).get('/api/products?limit=2');
    const v1 = await request(app).get('/api/v1/products?limit=2');
    assert.equal(legacy.status, 200);
    assert.deepEqual(legacy.body, v1.body);
    assert.equal(legacy.headers['api-version'], 'v1');
    assert.equal(legacy.headers.deprecation, `@${Date.UTC(2026, 11, 22) / 1000}`);
    assert.equal(legacy.headers.link, '</api/v1/products>; rel="successor-version"');
    assert.equal(legacy.headers.sunset, undefined, 'no sunset date until one is set');
  });

  it('13. keep the method, body and rules: no redirects', async () => {
    await createUser('legacy@example.com');
    const bad = await request(app).post('/api/auth/login').send({});
    assert.equal(bad.status, 400, 'validated like v1');
    assert.ok(bad.body.errors.email);
    const { token } = await login('legacy@example.com', '/api');
    assert.equal((await request(app).get('/api/users/profile')).status, 401, 'still protected');
    assert.equal((await request(app).get('/api/users/profile').set('Authorization', `Bearer ${token}`)).status, 200);
    assert.equal((await request(app).get('/api/admin/users').set('Authorization', `Bearer ${token}`)).status, 403);
  });

  it('14. move the sign-in cookies kept under /api/auth to /api/v1/auth', async () => {
    await createUser('move@example.com');
    const { refresh, device } = await login('move@example.com');
    assert.ok(device, 'the device cookie is set at sign-in');
    // What a browser signed in before versioning sends to /api/auth/refresh.
    const res = await request(app).post('/api/auth/refresh').set(CSRF).set('Cookie', `ss_refresh=${refresh}; ss_device=${device}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const cookies = setCookies(res);
    const at = (name: string, p: string, cleared: boolean) =>
      cookies.some((c) => c.startsWith(`${name}=`) && c.includes(`Path=${p};`) === true && /Expires=Thu, 01 Jan 1970/.test(c) === cleared);
    assert.ok(at('ss_refresh', '/api/v1/auth', false), 'new refresh cookie under /api/v1/auth');
    assert.ok(at('ss_refresh', '/api/auth', true), 'old refresh cookie cleared');
    assert.ok(at('ss_device', '/api/v1/auth', false), 'device cookie moved');
    assert.ok(at('ss_device', '/api/auth', true), 'old device cookie cleared');
    // The moved cookie works on v1.
    const next = cookieValue(res, 'ss_refresh')!;
    assert.equal((await request(app).post('/api/v1/auth/refresh').set(CSRF).set('Cookie', `ss_refresh=${next}`)).status, 200);
  });

  it('15. clear the old cookie when the old session is over too', async () => {
    const res = await request(app).post('/api/auth/refresh').set(CSRF).set('Cookie', `ss_refresh=${'a'.repeat(64)}`);
    assert.equal(res.status, 401);
    assert.ok(setCookies(res).some((c) => c.startsWith('ss_refresh=;') && c.includes('Path=/api/auth;')));
  });

  it('16. announce a sunset date when one is set', async () => {
    await withEnv({ API_LEGACY_SUNSET: '2027-06-30' }, async () => {
      const res = await request(app).get('/api/categories');
      assert.equal(res.headers.sunset, 'Wed, 30 Jun 2027 00:00:00 GMT');
      assert.equal((await request(app).get('/api/v1/version')).body.data.legacy.sunsetAt, '2027-06-30T00:00:00.000Z');
    });
  });

  it('17. stop answering with API_LEGACY_ROUTES=off, while v1 and the health check go on', async () => {
    await withEnv({ API_LEGACY_ROUTES: 'off' }, async () => {
      const res = await request(app).get('/api/products');
      assert.equal(res.status, 404);
      assert.equal(res.body.code, 'NOT_FOUND');
      assert.equal((await request(app).post('/api/auth/login').send({})).status, 404);
      assert.equal((await request(app).get('/api/v1/products')).status, 200);
      assert.equal((await request(app).get('/api/health')).status, 200);
      assert.equal((await request(app).get('/api/v1/version')).body.data.legacy.enabled, false);
    });
  });
});

// ---------- Security middleware ----------

describe('security middleware on every path', () => {
  it('18. sends the security headers on versioned and unsupported paths', async () => {
    for (const url of ['/api/v1/products', '/api/v2/products', '/api/products']) {
      const res = await request(app).get(url);
      assert.equal(res.headers['x-content-type-options'], 'nosniff', url);
      assert.equal(res.headers['x-powered-by'], undefined, url);
    }
  });

  it('19. lets the trusted frontend read the version headers (CORS)', async () => {
    await withEnv({ CLIENT_URL: 'https://shop.example.com' }, async () => {
      const res = await request(app).get('/api/v1/products').set('Origin', 'https://shop.example.com');
      assert.equal(res.headers['access-control-allow-origin'], 'https://shop.example.com');
      assert.equal(res.headers['access-control-allow-credentials'], 'true');
      assert.match(String(res.headers['access-control-expose-headers']), /API-Version/);
      const other = await request(app).get('/api/v1/products').set('Origin', 'https://evil.example.com');
      assert.equal(other.headers['access-control-allow-origin'], undefined);
    });
  });

  it('20. counts v1 and the old paths against the same rate limits', async () => {
    await createUser('limit@example.com');
    await withEnv({ LOGIN_RATE_LIMIT: '3' }, async () => {
      const wrong = { email: 'limit@example.com', password: 'Wrong1234' };
      // Use up the limit on v1 (earlier tests may already have used some of it)...
      const statuses: number[] = [];
      while (statuses.at(-1) !== 429 && statuses.length < 10) statuses.push((await request(app).post('/api/v1/auth/login').send(wrong)).status);
      assert.equal(statuses.at(-1), 429, statuses.join(','));
      assert.ok(statuses.slice(0, -1).every((s) => s === 401));
      // ...and the old path is no way around it.
      const legacy = await request(app).post('/api/auth/login').send(wrong);
      assert.equal(legacy.status, 429);
      assert.equal(legacy.body.code, 'RATE_LIMITED');
    });
  });

  it('21. rejects MongoDB operators on versioned paths like everywhere else', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: { $gt: '' }, password: PASSWORD });
    assert.equal(res.status, 400);
  });
});
