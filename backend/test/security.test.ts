// The security layer (docs/SECURITY.md): rate limits, Helmet's headers, and the request checks that refuse
// MongoDB operators, prototype keys, broken or oversized JSON, wrong types and HTML in free text.
//
//   npm test
//
// In-memory MongoDB.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

Object.assign(process.env, { NODE_ENV: 'test', JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex') });
// The defaults are what is tested here.
for (const name of ['LOGIN_RATE_LIMIT', 'PASSWORD_CHANGE_RATE_LIMIT', 'GOOGLE_LOGIN_RATE_LIMIT', 'ENABLE_HSTS', 'RATE_LIMIT_STORE']) delete process.env[name];
for (const name of ['EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'CLIENT_URL', 'JWT_SECRET']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: RateLimitHit } = await import('../src/models/RateLimitHit.ts');
const { securityHeaders } = await import('../src/middleware/securityHeaders.ts');
const { MongoRateLimitStore } = await import('../src/services/rateLimitStore.ts');
const { findUnsafe } = await import('../src/middleware/sanitizeMiddleware.ts');
const { validateRequest } = await import('../src/middleware/validateMiddleware.ts');
const z = await import('zod');
const { withoutTags } = await import('../src/validators/commonValidator.ts');
const { messageText } = await import('../src/validators/chatValidator.ts');

const PASSWORD = 'Secret123';
let mongod: MongoMemoryServer;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([User.init(), RateLimitHit.init()]);
  await User.create({ name: 'Alice Rahman', email: 'alice@example.com', password: PASSWORD, role: 'customer', isEmailVerified: true });
  await User.create({ name: 'Bilal Hossain', email: 'bilal@example.com', password: PASSWORD, role: 'customer', isEmailVerified: true });
});
after(async () => {
  app.set('trust proxy', false);
  await mongoose.disconnect();
  await mongod.stop();
});

/** Runs `fn` as if the API were behind one proxy, so X-Forwarded-For names the client. */
const behindProxy = async (fn: () => Promise<void>) => {
  app.set('trust proxy', 1);
  try {
    await fn();
  } finally {
    app.set('trust proxy', false);
  }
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
const login = (email: string, password: string, ip?: string) => {
  const req = request(app).post('/api/v1/auth/login');
  if (ip) req.set('X-Forwarded-For', ip);
  return req.send({ email, password });
};

// ---------- Helmet ----------

describe('security headers', () => {
  it('come with every API response, errors included', async () => {
    for (const path of ['/api', '/api/v1/no-such-thing']) {
      const res = await request(app).get(path);
      assert.equal(res.headers['x-content-type-options'], 'nosniff');
      assert.equal(res.headers['x-frame-options'], 'DENY');
      assert.equal(res.headers['referrer-policy'], 'no-referrer');
      assert.match(res.headers['content-security-policy'], /default-src 'none'/);
      assert.match(res.headers['content-security-policy'], /frame-ancestors 'none'/);
      assert.equal(res.headers['cross-origin-resource-policy'], 'same-origin', 'only the photo routes allow other sites');
      assert.match(res.headers['permissions-policy'], /camera=\(\)/);
      assert.equal(res.headers['x-powered-by'], undefined);
    }
  });

  it('leave out HSTS outside production, and send it on HTTPS in production or when asked', async () => {
    assert.equal((await request(app).get('/api')).headers['strict-transport-security'], undefined);
    // Behind a proxy that says the request came over HTTPS, as on Render.
    const mini = (env: Record<string, string | undefined>) => {
      const old = { NODE_ENV: process.env.NODE_ENV, ENABLE_HSTS: process.env.ENABLE_HSTS };
      Object.assign(process.env, env);
      for (const [k, v] of Object.entries(env)) if (v === undefined) delete process.env[k];
      const a = express().set('trust proxy', 1).use(securityHeaders()).get('/', (_req, res) => res.json({}));
      Object.assign(process.env, old);
      if (old.ENABLE_HSTS === undefined) delete process.env.ENABLE_HSTS;
      return request(a).get('/').set('X-Forwarded-Proto', 'https');
    };
    assert.equal((await mini({ NODE_ENV: 'production', ENABLE_HSTS: undefined })).headers['strict-transport-security'], 'max-age=31536000; includeSubDomains');
    assert.equal((await mini({ NODE_ENV: 'production', ENABLE_HSTS: 'false' })).headers['strict-transport-security'], undefined);
    assert.match((await mini({ NODE_ENV: 'development', ENABLE_HSTS: 'true' })).headers['strict-transport-security'], /max-age=/);
  });

  it('keep CORS working for the frontend', async () => {
    const res = await request(app).options('/api/v1/products').set('Origin', 'http://localhost:5173').set('Access-Control-Request-Method', 'GET');
    assert.equal(res.status, 204);
    assert.equal(res.headers['access-control-allow-origin'], 'http://localhost:5173');
    assert.equal(res.headers['access-control-allow-credentials'], 'true');
  });
});

// ---------- Rate limits ----------

describe('the general API limit', () => {
  it('answers 429 with JSON and RateLimit headers once an IP is over it, and other IPs carry on', async () => {
    await withEnv('RATE_LIMIT_MAX_REQUESTS', '5', () =>
      behindProxy(async () => {
        for (let i = 0; i < 5; i++) {
          const ok = await request(app).get('/api').set('X-Forwarded-For', '198.51.100.1');
          assert.equal(ok.status, 200);
          assert.match(ok.headers.ratelimit, /r=\d+; t=\d+/);
          assert.match(ok.headers['ratelimit-policy'], /q=5; w=900/);
        }
        const res = await request(app).get('/api').set('X-Forwarded-For', '198.51.100.1');
        assert.equal(res.status, 429);
        assert.deepEqual(Object.keys(res.body).sort(), ['code', 'message', 'retryAfter', 'success']);
        assert.equal(res.body.success, false);
        assert.equal(res.body.code, 'RATE_LIMITED');
        assert.equal(res.body.message, 'Too many requests. Please try again later.');
        assert.ok(Number(res.headers['retry-after']) > 0);
        assert.equal(res.headers['x-content-type-options'], 'nosniff', 'headers on refusals too');

        // Someone else is not affected, and the health check and photos never count.
        assert.equal((await request(app).get('/api').set('X-Forwarded-For', '198.51.100.2')).status, 200);
        assert.notEqual((await request(app).get('/api/v1/health').set('X-Forwarded-For', '198.51.100.1')).status, 429);
        assert.notEqual((await request(app).get('/api/uploads/products/x.webp').set('X-Forwarded-For', '198.51.100.1')).status, 429);
      }),
    );
  });

  it('can’t be dodged with a made-up X-Forwarded-For when no proxy is trusted', async () => {
    await withEnv('RATE_LIMIT_MAX_REQUESTS', '3', async () => {
      // Without "trust proxy" the header is ignored: all three fake IPs are the same client.
      const first = await request(app).get('/api').set('X-Forwarded-For', '203.0.113.50');
      const before = Number(/r=(\d+)/.exec(first.headers.ratelimit)![1]);
      const next = await request(app).get('/api').set('X-Forwarded-For', '203.0.113.51');
      assert.equal(Number(/r=(\d+)/.exec(next.headers.ratelimit)?.[1] ?? 0), Math.max(0, before - 1));
    });
  });
});

describe('the sign-in limit', () => {
  it('allows 5 wrong passwords per IP in 15 minutes, then answers 429; good sign-ins don’t count', async () => {
    await behindProxy(async () => {
      for (let i = 0; i < 3; i++) assert.equal((await login('alice@example.com', PASSWORD, '192.0.2.10')).status, 200);
      // Failed sign-ins (wrong password: 401, or a paused account: 423) count; each one a different address.
      for (let i = 0; i < 5; i++) assert.ok([401, 423].includes((await login(`nobody${i}@example.com`, 'Wrong1234', '192.0.2.10')).status));
      const res = await login('alice@example.com', PASSWORD, '192.0.2.10');
      assert.equal(res.status, 429);
      assert.equal(res.body.code, 'RATE_LIMITED');
      assert.match(res.body.message, /Too many failed sign-in attempts/);
      // Another network can still sign in.
      assert.equal((await login('alice@example.com', PASSWORD, '192.0.2.11')).status, 200);
    });
  });
});

describe('sensitive operations', () => {
  it('allow 5 password changes per account in 15 minutes', async () => {
    const token = (await login('bilal@example.com', PASSWORD)).body.data.accessToken as string;
    const change = () =>
      request(app)
        .put('/api/v1/users/change-password')
        .set('Authorization', `Bearer ${token}`)
        .send({ currentPassword: 'Wrong1234', newPassword: 'NewSecret123', confirmPassword: 'NewSecret123' });
    for (let i = 0; i < 5; i++) assert.notEqual((await change()).status, 429);
    const res = await change();
    assert.equal(res.status, 429);
    assert.match(res.body.message, /password change attempts/);
  });
});

describe('the shared store (RATE_LIMIT_STORE=mongo)', () => {
  it('counts atomically, starts again after the window, and forgets on reset', async () => {
    const store = new MongoRateLimitStore('TEST_STORE');
    store.init({ windowMs: 1500 } as never);
    const hits = await Promise.all(Array.from({ length: 20 }, () => store.increment('k')));
    assert.deepEqual(hits.map((h) => h.totalHits).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1));
    assert.equal((await store.get('k'))?.totalHits, 20);
    await store.decrement('k');
    assert.equal((await store.get('k'))?.totalHits, 19);
    await new Promise((r) => setTimeout(r, 1600));
    assert.equal(await store.get('k'), undefined);
    assert.equal((await store.increment('k')).totalHits, 1);
    await store.resetKey('k');
    assert.equal(await store.get('k'), undefined);
  });

  it('is shared by two server instances', async () => {
    const server = () =>
      express()
        .use(rateLimit({ windowMs: 60_000, limit: 3, store: new MongoRateLimitStore('TEST_SHARED'), standardHeaders: 'draft-8', legacyHeaders: false }))
        .get('/', (_req, res) => res.json({ ok: true }));
    const [one, two] = [server(), server()];
    assert.equal((await request(one).get('/')).status, 200);
    assert.equal((await request(two).get('/')).status, 200);
    assert.equal((await request(one).get('/')).status, 200);
    assert.equal((await request(two).get('/')).status, 429, 'the fourth request is refused whichever server gets it');
  });
});

// ---------- Request checks ----------

describe('NoSQL injection', () => {
  it('refuses MongoDB operators in the body with the field’s own error, and never signs anyone in', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: { $ne: null }, password: { $gt: '' } });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'VALIDATION_ERROR');
    assert.ok(res.body.errors.email);
    assert.equal(res.body.data, undefined);
  });

  it('refuses an operator that a free-form schema let through', async () => {
    const mini = express()
      .use(express.json())
      .post('/', validateRequest({ body: z.object({ filter: z.record(z.string(), z.unknown()) }) }), (_req, res) => res.json({ ok: true }));
    assert.equal((await request(mini).post('/').send({ filter: { brand: 'Sony' } })).status, 200);
    const res = await request(mini).post('/').send({ filter: { brand: { $regex: '.*' } } });
    assert.deepEqual([res.status, res.body.code, Object.keys(res.body.errors)], [400, 'VALIDATION_ERROR', ['filter']]);
  });

  it('refuses operators in the query string and nested deep inside a body', async () => {
    assert.equal((await request(app).get('/api/v1/products?$where=sleep(1000)')).status, 400);
    assert.equal((await request(app).post('/api/v1/newsletter').send({ email: 'a@b.co', extra: { list: [{ $where: '1' }] } })).status, 400);
    // Express reads "search[$ne]=x" as the plain key "search[$ne]": no object, so nothing to inject. The list ignores it.
    assert.equal((await request(app).get('/api/v1/products?search[$ne]=x')).status, 200);
  });

  it('refuses prototype keys, NUL characters and very deep nesting', async () => {
    const raw = (body: string) => request(app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send(body);
    assert.equal((await raw('{"email":"a@b.co","password":"x","__proto__":{"isAdmin":true}}')).status, 400);
    assert.equal((await raw('{"email":"a@b.co","password":"x","constructor":{"prototype":{}}}')).status, 400);
    assert.equal((await raw('{"email":"a@b.co","password":"x","a\\u0000b":1}')).status, 400);
    let deep = '"x"';
    for (let i = 0; i < 12; i++) deep = `{"a":${deep}}`;
    assert.equal((await raw(`{"email":"a@b.co","password":"x","deep":${deep}}`)).status, 400);
    assert.equal(({} as Record<string, unknown>).isAdmin, undefined, 'Object.prototype untouched');
  });

  it('finds the exact place of a problem', () => {
    assert.equal(findUnsafe({ a: [{ b: 1 }, { $gt: 1 }] }, 'body', { operators: true }), 'body.a.1.$gt');
    assert.equal(findUnsafe({ a: [{ b: 1 }, { constructor: 1 }] }, 'body'), 'body.a.1.constructor');
    assert.equal(findUnsafe({ name: 'Rahim', tags: ['a', 'b'], price: 10 }, 'body', { operators: true }), null);
    assert.equal(findUnsafe(Buffer.alloc(10), 'body'), null, 'uploaded bytes are not walked');
  });
});

describe('input validation', () => {
  it('refuses malformed JSON with 400 and no internals', async () => {
    const res = await request(app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send('{"email": "a@b.co",');
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, { success: false, code: 'BAD_REQUEST', message: 'Request body is not valid JSON' });
  });

  it('refuses bodies over 100 KB with 413', async () => {
    const res = await request(app).post('/api/v1/newsletter').send({ email: 'a@b.co', padding: 'x'.repeat(110 * 1024) });
    assert.equal(res.status, 413);
    assert.equal(res.body.code, 'PAYLOAD_TOO_LARGE');
  });

  it('names each invalid field: bad email, wrong types, unknown fields', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({ name: 12345, email: 'not-an-email', password: 'short', confirmPassword: 'short', accountType: 'customer', role: 'admin' });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'VALIDATION_ERROR');
    assert.ok(res.body.errors.email, 'email');
    assert.ok(res.body.errors.name, 'name');
    assert.ok(res.body.errors.role, 'unknown field refused');
    assert.doesNotMatch(JSON.stringify(res.body), /stack|node_modules|mongo|at \//i);
  });

  it('refuses markup in names', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({ name: '<img src=x onerror=alert(1)>', email: 'x@example.com', password: PASSWORD, confirmPassword: PASSWORD, accountType: 'customer' });
    assert.equal(res.status, 400);
    assert.match(res.body.errors.name, /invalid characters/);
  });
});

describe('XSS in free text', () => {
  it('removes tags and script contents, and keeps ordinary text', () => {
    assert.equal(withoutTags('<script>alert(1)</script>Hello <b>there</b>'), 'Hello there');
    assert.equal(withoutTags('<img src=x onerror="alert(1)">Nice'), 'Nice');
    assert.equal(withoutTags('<scr<script>x</script>ipt>alert(1)</script>ok'), 'alert(1)ok');
    assert.equal(withoutTags('<iframe src="//evil"></iframe><!-- hi -->Done'), 'Done');
    assert.equal(withoutTags('Price < 500 and > 300, love it <3'), 'Price < 500 and > 300, love it <3');
  });

  it('cleans chat messages before they are saved', () => {
    assert.equal(messageText.parse('Is it <b>blue</b>?<script>steal()</script>\nPrice < 500'), 'Is it blue?\nPrice < 500');
  });
});
