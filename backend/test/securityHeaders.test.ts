// Strict Content-Security-Policy and security headers (docs/SECURITY_HEADERS.md): the API's own headers,
// HSTS only on HTTPS in production, the photo routes still usable by the shop on another site, the
// violation report endpoint (both browser formats, cleaned, de-duplicated, capped, limited, admin-only to
// read), and the frontend's policy (frontend/security-headers.mjs and the vercel.json made from it).
//
//   npm test
//
// In-memory MongoDB.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, describe, it } from 'node:test';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: '100000',
  LOGIN_GUESS_DAILY_LIMIT: '100000',
  CSP_REPORT_RATE_LIMIT: '100000',
  RATE_LIMIT_MAX_REQUESTS: '100000',
});
for (const name of ['CLIENT_URL', 'JWT_SECRET', 'ENABLE_HSTS', 'HSTS_MAX_AGE', 'HSTS_INCLUDE_SUBDOMAINS', 'HSTS_PRELOAD', 'CSP_REPORT_URI', 'CSP_REPORT_MAX_DISTINCT', 'CSP_REPORT_RETENTION_DAYS', 'RATE_LIMIT_STORE']) {
  delete process.env[name];
}

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: CspViolation } = await import('../src/models/CspViolation.ts');
const { securityHeaders } = await import('../src/middleware/securityHeaders.ts');
const { safeUrl } = await import('../src/services/cspReports.ts');

interface FrontendHeaders {
  googleFramePolicy: (o: { reportUri?: string | null; upgrade?: boolean }) => string;
  headerRules: (o: { apiUrl?: string; reportOnly?: boolean; reportUri?: string | null; https?: boolean }) => { source: string; headers: [string, string][] }[];
  strictPolicy: (o: { apiUrl?: string; reportUri?: string | null; upgrade?: boolean }) => string;
  securityHeaders: (o: { apiUrl?: string; reportOnly?: boolean; reportUri?: string | null; https?: boolean }) => [string, string][];
  settingsFrom: (env: Record<string, string | undefined>) => { apiUrl: string; reportOnly: boolean; reportUri: string | null };
}
const frontendFile = new URL('../../frontend/security-headers.mjs', import.meta.url).href;
const frontend = (await import(frontendFile)) as FrontendHeaders;

const PASSWORD = 'Secret123';
const PAGE = 'http://localhost:5173';
let mongod: MongoMemoryServer;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([User.init(), CspViolation.init()]);
  await User.create({ name: 'Store Admin', email: 'admin@example.com', password: PASSWORD, role: 'admin', isEmailVerified: true });
  await User.create({ name: 'Alice Rahman', email: 'alice@example.com', password: PASSWORD, role: 'customer', isEmailVerified: true });
});
after(async () => {
  app.set('trust proxy', false);
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await CspViolation.deleteMany({});
});

const withEnv = async (vars: Record<string, string>, fn: () => Promise<void>) => {
  const old = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
  Object.assign(process.env, vars);
  try {
    await fn();
  } finally {
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
};
const tokenOf = async (email: string) => {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.accessToken as string;
};

/** A report in the older report-uri format. */
const legacyReport = (fields: Record<string, unknown>) =>
  request(app)
    .post('/api/v1/security/csp-report')
    .set('Content-Type', 'application/csp-report')
    .send(JSON.stringify({ 'csp-report': fields }));
/** Reports in the Reporting API format. */
const reportingApi = (bodies: Record<string, unknown>[], type = 'csp-violation') =>
  request(app)
    .post('/api/v1/security/csp-report')
    .set('Content-Type', 'application/reports+json')
    .send(JSON.stringify(bodies.map((body) => ({ type, age: 10, url: PAGE, user_agent: 'Test', body }))));

// ---------- The API's own headers ----------

describe("the API's security headers", () => {
  it('forbid everything a page could do, on answers and errors alike', async () => {
    for (const path of ['/api/v1/health', '/api/v1/no-such-thing']) {
      const res = await request(app).get(path);
      const csp = res.headers['content-security-policy'];
      for (const d of ["default-src 'none'", "frame-ancestors 'none'", "base-uri 'none'", "form-action 'none'", 'report-uri /api/v1/security/csp-report']) {
        assert.ok(csp.includes(d), `${path}: ${d} in ${csp}`);
      }
      assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
      assert.equal(res.headers['content-security-policy-report-only'], undefined, 'the API policy is always enforced');
      assert.equal(res.headers['x-content-type-options'], 'nosniff');
      assert.equal(res.headers['x-frame-options'], 'DENY');
      assert.equal(res.headers['referrer-policy'], 'no-referrer');
      assert.equal(res.headers['cross-origin-opener-policy'], 'same-origin');
      assert.equal(res.headers['cross-origin-resource-policy'], 'same-origin');
      assert.equal(res.headers['cross-origin-embedder-policy'], undefined);
      for (const feature of ['camera', 'microphone', 'geolocation', 'payment', 'usb', 'accelerometer', 'gyroscope']) {
        assert.ok(res.headers['permissions-policy'].includes(`${feature}=()`), feature);
      }
    }
  });

  it('let the shop on another site show photos (CORP cross-origin on the photo routes only)', async () => {
    const res = await request(app).get('/api/uploads/products/00000000-0000-4000-8000-000000000000.jpg');
    assert.equal(res.headers['cross-origin-resource-policy'], 'cross-origin');
  });

  it('keep credentialed CORS for the frontend', async () => {
    const res = await request(app).get('/api/v1/health').set('Origin', PAGE);
    assert.equal(res.headers['access-control-allow-origin'], PAGE);
    assert.equal(res.headers['access-control-allow-credentials'], 'true');
  });

  it('can stop sending reports with CSP_REPORT_URI=off', async () => {
    await withEnv({ CSP_REPORT_URI: 'off' }, async () => {
      const a = express().use(securityHeaders()).get('/', (_req, res) => res.json({}));
      assert.doesNotMatch((await request(a).get('/')).headers['content-security-policy'], /report-uri/);
    });
  });
});

describe('HSTS', () => {
  const appWith = (vars: Record<string, string>) => {
    const old = Object.fromEntries(Object.keys(vars).map((k) => [k, process.env[k]]));
    Object.assign(process.env, vars);
    const a = express().set('trust proxy', 1).use(securityHeaders()).get('/', (_req, res) => res.json({}));
    for (const [k, v] of Object.entries(old)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    return a;
  };

  it('is sent in production on HTTPS only, for a year with subdomains', async () => {
    const a = appWith({ NODE_ENV: 'production' });
    assert.equal((await request(a).get('/').set('X-Forwarded-Proto', 'https')).headers['strict-transport-security'], 'max-age=31536000; includeSubDomains');
    assert.equal((await request(a).get('/')).headers['strict-transport-security'], undefined, 'never on plain HTTP');
  });

  it('is not sent in development, even on HTTPS', async () => {
    const a = appWith({ NODE_ENV: 'development' });
    assert.equal((await request(a).get('/').set('X-Forwarded-Proto', 'https')).headers['strict-transport-security'], undefined);
  });

  it('adds preload only when asked, with subdomains and at least a year', async () => {
    const on = appWith({ NODE_ENV: 'production', HSTS_PRELOAD: 'true' });
    assert.equal((await request(on).get('/').set('X-Forwarded-Proto', 'https')).headers['strict-transport-security'], 'max-age=31536000; includeSubDomains; preload');
    const short = appWith({ NODE_ENV: 'production', HSTS_PRELOAD: 'true', HSTS_MAX_AGE: '600' });
    assert.equal((await request(short).get('/').set('X-Forwarded-Proto', 'https')).headers['strict-transport-security'], 'max-age=600; includeSubDomains');
    const noSub = appWith({ NODE_ENV: 'production', HSTS_PRELOAD: 'true', HSTS_INCLUDE_SUBDOMAINS: 'false' });
    assert.equal((await request(noSub).get('/').set('X-Forwarded-Proto', 'https')).headers['strict-transport-security'], 'max-age=31536000');
  });
});

// ---------- Violation reports ----------

describe('POST /api/v1/security/csp-report', () => {
  it('stores a report-uri report, with query strings and fragments cut off', async () => {
    const res = await legacyReport({
      'document-uri': `${PAGE}/checkout?token=secret#pay`,
      'blocked-uri': 'https://evil.example/x.js?email=a@b.c',
      'effective-directive': 'script-src-elem',
      'violated-directive': 'script-src-elem',
      'original-policy': "default-src 'self'",
      'script-sample': 'alert(document.cookie)',
      disposition: 'enforce',
      'source-file': `${PAGE}/assets/index.js?v=1`,
      'line-number': 12,
      'column-number': 3,
    });
    assert.equal(res.status, 204);
    const docs = await CspViolation.find().lean();
    assert.equal(docs.length, 1);
    const [d] = docs;
    assert.equal(d.directive, 'script-src-elem');
    assert.equal(d.documentUri, `${PAGE}/checkout`);
    assert.equal(d.blockedUri, 'https://evil.example/x.js');
    assert.equal(d.sourceFile, `${PAGE}/assets/index.js`);
    assert.equal(d.disposition, 'enforce');
    assert.equal(d.line, 12);
    const stored = JSON.stringify(d);
    for (const secret of ['secret', 'a@b.c', 'alert', 'default-src']) assert.ok(!stored.includes(secret), `${secret} is not stored`);
  });

  it('stores Reporting API reports, ignores other report types, and counts repeats in one document', async () => {
    const body = { documentURL: `${PAGE}/`, blockedURL: 'inline', effectiveDirective: 'style-src-attr', disposition: 'report' };
    assert.equal((await reportingApi([body, body])).status, 204);
    assert.equal((await reportingApi([body])).status, 204);
    assert.equal((await reportingApi([{ id: 'x', message: 'deprecated' }], 'deprecation')).status, 204);
    const docs = await CspViolation.find().lean();
    assert.equal(docs.length, 1);
    assert.equal(docs[0].count, 3);
    assert.equal(docs[0].blockedUri, 'inline');
    assert.equal(docs[0].disposition, 'report');
  });

  it('ignores reports about other websites and from browser extensions, and still answers 204', async () => {
    const foreign = await legacyReport({ 'document-uri': 'https://evil.example/', 'blocked-uri': 'inline', 'effective-directive': 'script-src' });
    const extension = await legacyReport({ 'document-uri': `${PAGE}/`, 'blocked-uri': 'chrome-extension://abc/x.js', 'effective-directive': 'script-src' });
    const noDirective = await legacyReport({ 'document-uri': `${PAGE}/`, 'blocked-uri': 'inline', 'effective-directive': '<b>' });
    for (const res of [foreign, extension, noDirective]) assert.equal(res.status, 204);
    assert.equal(await CspViolation.countDocuments(), 0);
  });

  it('refuses what is not a report (400) and anything over 16 KB (413)', async () => {
    const bad = await request(app).post('/api/v1/security/csp-report').set('Content-Type', 'application/csp-report').send('{"hello":"world"}');
    assert.equal(bad.status, 400);
    const tooMany = await reportingApi(Array.from({ length: 21 }, () => ({ documentURL: `${PAGE}/` })));
    assert.equal(tooMany.status, 400);
    const big = await legacyReport({ 'document-uri': `${PAGE}/`, 'blocked-uri': 'x'.repeat(17_000), 'effective-directive': 'img-src' });
    assert.equal(big.status, 413);
    const operator = await legacyReport({ 'document-uri': { $gt: '' }, 'effective-directive': 'img-src' });
    assert.equal(operator.status, 400);
    assert.equal(await CspViolation.countDocuments(), 0);
  });

  it('keeps at most CSP_REPORT_MAX_DISTINCT kinds, still counting the ones it has', async () => {
    await withEnv({ CSP_REPORT_MAX_DISTINCT: '10' }, async () => {
      for (let i = 0; i < 12; i++) {
        await legacyReport({ 'document-uri': `${PAGE}/p${i}`, 'blocked-uri': 'inline', 'effective-directive': 'script-src' }).expect(204);
      }
      assert.equal(await CspViolation.countDocuments(), 10);
      await legacyReport({ 'document-uri': `${PAGE}/p0`, 'blocked-uri': 'inline', 'effective-directive': 'script-src' }).expect(204);
      assert.equal((await CspViolation.findOne({ documentUri: `${PAGE}/p0` }).lean())?.count, 2);
    });
  });

  it('is rate limited per IP address', async () => {
    app.set('trust proxy', 1);
    try {
      await withEnv({ CSP_REPORT_RATE_LIMIT: '3' }, async () => {
        const send = (ip: string) =>
          request(app).post('/api/v1/security/csp-report').set('X-Forwarded-For', ip).set('Content-Type', 'application/csp-report')
            .send(JSON.stringify({ 'csp-report': { 'document-uri': `${PAGE}/`, 'blocked-uri': 'inline', 'effective-directive': 'script-src' } }));
        for (let i = 0; i < 3; i++) assert.equal((await send('203.0.113.7')).status, 204);
        const res = await send('203.0.113.7');
        assert.equal(res.status, 429);
        assert.equal(res.body.code, 'RATE_LIMITED');
        assert.equal((await send('203.0.113.8')).status, 204, 'other addresses carry on');
      });
    } finally {
      app.set('trust proxy', false);
    }
  });

  it('cuts addresses safely', () => {
    assert.equal(safeUrl('https://shop.example/a/b?x=1#y'), 'https://shop.example/a/b');
    assert.equal(safeUrl('data:image/png;base64,AAAA'), 'data:');
    assert.equal(safeUrl('eval'), 'eval');
    assert.equal(safeUrl('javascript:alert(1)'), 'javascript:');
    assert.equal(safeUrl('not a url'), '');
  });
});

describe('GET /api/v1/security/csp-reports', () => {
  const seed = async () => {
    await legacyReport({ 'document-uri': `${PAGE}/`, 'blocked-uri': 'https://evil.example/a.js', 'effective-directive': 'script-src-elem', disposition: 'enforce' }).expect(204);
    await reportingApi([{ documentURL: `${PAGE}/cart`, blockedURL: 'inline', effectiveDirective: 'style-src-attr', disposition: 'report' }]).expect(204);
  };

  it('is for admins only', async () => {
    assert.equal((await request(app).get('/api/v1/security/csp-reports')).status, 401);
    const customer = await tokenOf('alice@example.com');
    assert.equal((await request(app).get('/api/v1/security/csp-reports').set('Authorization', `Bearer ${customer}`)).status, 403);
  });

  it('lists the reports with stats, filters and the header settings, never cached', async () => {
    await seed();
    const token = await tokenOf('admin@example.com');
    const get = (q = '') => request(app).get(`/api/v1/security/csp-reports${q}`).set('Authorization', `Bearer ${token}`);
    const res = await get();
    assert.equal(res.status, 200);
    assert.match(res.headers['cache-control'], /no-store/);
    assert.equal(res.body.total, 2);
    assert.deepEqual(res.body.stats, { distinct: 2, occurrences: 2, last24h: 2, enforced: 1, reportOnly: 1 });
    assert.deepEqual(res.body.directives, ['script-src-elem', 'style-src-attr']);
    assert.equal(res.body.config.reportUri, '/api/v1/security/csp-report');
    assert.equal(res.body.config.hsts.enabled, false);
    assert.match(res.body.config.permissionsPolicy, /camera=\(\)/);
    assert.equal((await get('?disposition=report')).body.reports[0].directive, 'style-src-attr');
    assert.equal((await get('?directive=script-src-elem')).body.total, 1);
    assert.equal((await get('?search=evil')).body.reports[0].blockedUri, 'https://evil.example/a.js');
    assert.equal((await get('?directive=<script>')).status, 400);
    assert.equal((await get('?disposition=maybe')).status, 400);
  });
});

// ---------- The frontend's headers ----------

describe("the frontend's policy (frontend/security-headers.mjs)", () => {
  const API = 'https://shopsphere-api.onrender.com';

  it('has no unsafe-inline, no unsafe-eval, no nonce and no wildcard once the API address is known', () => {
    const policy = frontend.strictPolicy({ apiUrl: API, reportUri: `${API}/api/v1/security/csp-report`, upgrade: true });
    assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval|nonce-|\*/);
    for (const d of [
      "default-src 'self'",
      "script-src 'self';",
      "style-src 'self' https://fonts.googleapis.com;",
      "frame-src 'self';",
      "object-src 'none'",
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      // The API, and Firebase's two push token endpoints (docs/PUSH_NOTIFICATIONS.md).
      `connect-src 'self' ${API} wss://shopsphere-api.onrender.com https://firebaseinstallations.googleapis.com https://fcmregistrations.googleapis.com;`,
      // The shop's own push service worker only.
      "worker-src 'self';",
      'upgrade-insecure-requests',
      `report-uri ${API}/api/v1/security/csp-report`,
    ]) {
      assert.ok(policy.includes(d), d);
    }
    assert.ok(!/(^|; )img-src[^;]*data:/.test(policy), 'no data: images');
    assert.doesNotMatch(policy, /accounts\.google\.com/, "Google's script stays on its frame page");
  });

  it("keeps Google's inline styles on the sign-in frame page, which only the shop may frame", () => {
    const frame = frontend.googleFramePolicy({ reportUri: null, upgrade: true });
    assert.match(frame, /default-src 'none'/);
    assert.match(frame, /script-src 'self' https:\/\/accounts\.google\.com\/gsi\/client;/);
    assert.match(frame, /frame-ancestors 'self'/);
    assert.match(frame, /form-action 'none'/);
    assert.doesNotMatch(frame, /unsafe-eval|script-src[^;]*unsafe-inline/);
    const rules = frontend.headerRules({ apiUrl: API, reportOnly: false, reportUri: null, https: true });
    const frameRule = Object.fromEntries(rules.find((r) => r.source === '/google-signin.html')?.headers ?? []);
    assert.equal(frameRule['X-Frame-Options'], 'SAMEORIGIN');
    // Vercel's source patterns are regular expressions here.
    const pageSource = new RegExp(`^${rules[0].source}$`);
    assert.ok(pageSource.test('/checkout') && !pageSource.test('/google-signin.html'), 'the page rule leaves out the frame page');
  });

  it('rolls out in Report-Only by default, keeping the earlier policy enforced, and enforces with CSP_REPORT_ONLY=false', () => {
    const rollout = Object.fromEntries(frontend.securityHeaders({ ...frontend.settingsFrom({ VITE_API_URL: API }), https: true }));
    assert.ok(rollout['Content-Security-Policy']);
    assert.ok(rollout['Content-Security-Policy-Report-Only']);
    assert.match(rollout['Content-Security-Policy-Report-Only'], new RegExp(`report-uri ${API}/api/v1/security/csp-report$`));
    const enforced = Object.fromEntries(frontend.securityHeaders({ ...frontend.settingsFrom({ VITE_API_URL: API, CSP_REPORT_ONLY: 'false' }), https: true }));
    assert.equal(enforced['Content-Security-Policy-Report-Only'], undefined);
    assert.doesNotMatch(enforced['Content-Security-Policy'], /unsafe-inline|unsafe-eval/);
    assert.match(enforced['Content-Security-Policy'], /upgrade-insecure-requests/);
    for (const [name, value] of [
      ['X-Content-Type-Options', 'nosniff'],
      ['X-Frame-Options', 'DENY'],
      ['Referrer-Policy', 'strict-origin-when-cross-origin'],
      ['Cross-Origin-Opener-Policy', 'same-origin-allow-popups'],
      ['Cross-Origin-Resource-Policy', 'same-origin'],
    ]) {
      assert.equal(enforced[name], value, name);
    }
    assert.equal(enforced['Cross-Origin-Embedder-Policy'], undefined);
    assert.equal(enforced['Strict-Transport-Security'], undefined, 'Vercel sends HSTS itself');
  });

  it('is what frontend/vercel.json sends', () => {
    const vercel = JSON.parse(readFileSync(new URL('../../frontend/vercel.json', import.meta.url), 'utf8')) as {
      headers: { source: string; headers: { key: string; value: string }[] }[];
    };
    const pages = vercel.headers.find((h) => h.source.startsWith('/((?!google-signin'));
    assert.ok(vercel.headers.some((h) => h.source === '/google-signin.html'), 'the frame page has its own rule');
    const sent = Object.fromEntries((pages?.headers ?? []).map((h) => [h.key, h.value]));
    for (const name of ['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Permissions-Policy', 'Cross-Origin-Opener-Policy']) assert.ok(sent[name], name);
    const strict = sent['Content-Security-Policy-Report-Only'] ?? sent['Content-Security-Policy'];
    assert.doesNotMatch(strict, /unsafe-inline|unsafe-eval|nonce-/);
    assert.match(strict, /object-src 'none'/);
  });
});
