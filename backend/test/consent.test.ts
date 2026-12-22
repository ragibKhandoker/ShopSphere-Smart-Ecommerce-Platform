// Cookie consent (docs/COOKIE_CONSENT.md): saving a browser's decision, its history, the admin statistics and
// records, and analytics that only count with consent.
//
//   npm test
//
// In-memory MongoDB.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { AdminConsentRecord } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: '100000',
  CONSENT_RATE_LIMIT: '100000',
  STORE_VIEW_RATE_LIMIT: '100000',
  SEARCH_EVENT_RATE_LIMIT: '100000',
});
for (const name of ['EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'CLIENT_URL', 'JWT_SECRET']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: ConsentRecord } = await import('../src/models/ConsentRecord.ts');
const { default: User } = await import('../src/models/User.js');
const { default: SearchClaim } = await import('../src/models/SearchClaim.ts');
const { StoreVisit } = await import('../src/models/StoreVisit.ts');

const PASSWORD = 'Secret123';
let mongod: MongoMemoryServer;
let adminToken = '';
let customerToken = '';

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([ConsentRecord.init(), User.init(), SearchClaim.init(), StoreVisit.init()]);
  await User.create({ name: 'Store Admin', email: 'admin@example.com', password: PASSWORD, role: 'admin', isEmailVerified: true });
  await User.create({ name: 'Rahim Ahmed', email: 'rahim@example.com', password: PASSWORD, role: 'customer', isEmailVerified: true });
  await User.create({
    name: 'Gazi Seller',
    email: 'gadget@example.com',
    password: PASSWORD,
    role: 'seller',
    isEmailVerified: true,
    seller: { shopName: 'Gadget House', slug: 'gadget-house', status: 'approved', businessType: 'individual', appliedAt: new Date() },
  });
  const login = async (email: string) => (await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD })).body.data.accessToken as string;
  adminToken = await login('admin@example.com');
  customerToken = await login('rahim@example.com');
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await Promise.all([ConsentRecord.deleteMany({}), SearchClaim.deleteMany({}), StoreVisit.deleteMany({})]);
});

const id = () => crypto.randomUUID();
const choices = (functional: boolean, analytics: boolean, marketing: boolean) => ({ functional, analytics, marketing });
const save = (consentId: string, c = choices(true, true, true), version = '2026-12', cookie?: string) => {
  const req = request(app).post('/api/v1/consent');
  if (cookie) req.set('Cookie', cookie);
  return req.send({ consentId, version, ...c });
};
const admin = (path: string, token = adminToken) => request(app).get(`/api/v1/admin/consent${path}`).set('Authorization', `Bearer ${token}`);

describe('saving a decision', () => {
  it('creates an anonymous record with the status worked out from the choices', async () => {
    const consentId = id();
    const res = await save(consentId);
    assert.equal(res.status, 201);
    assert.deepEqual(Object.keys(res.body.consent).sort(), ['analytics', 'consentId', 'consentedAt', 'createdAt', 'functional', 'marketing', 'necessary', 'status', 'version']);
    assert.deepEqual([res.body.consent.status, res.body.consent.necessary], ['accepted_all', true]);
    assert.equal((await save(id(), choices(false, false, false))).body.consent.status, 'rejected_optional');
    assert.equal((await save(id(), choices(true, false, false))).body.consent.status, 'customized');
    const stored = await ConsentRecord.findOne({ consentId }).lean();
    assert.doesNotMatch(JSON.stringify(stored), /127\.0\.0\.1|::1|user-?agent|ip/i, 'no network or device data');
  });

  it('updates the same record, keeps the history, and adds nothing when unchanged', async () => {
    const consentId = id();
    await save(consentId);
    const again = await save(consentId);
    assert.equal(again.status, 200);
    const changed = await save(consentId, choices(true, false, false));
    assert.equal(changed.body.consent.status, 'customized');
    const renewed = await save(consentId, choices(true, false, false), '2027-01');
    assert.equal(renewed.body.consent.version, '2027-01');
    const doc = await ConsentRecord.findOne({ consentId }).lean();
    assert.equal(await ConsentRecord.countDocuments(), 1, 'no duplicates');
    assert.deepEqual(doc!.history.map((h) => [h.status, h.version]), [['accepted_all', '2026-12'], ['customized', '2026-12'], ['customized', '2027-01']]);
  });

  it('is one record when the first save is sent twice at once', async () => {
    const consentId = id();
    await Promise.all([save(consentId), save(consentId)]);
    assert.equal(await ConsentRecord.countDocuments({ consentId }), 1);
  });

  it('can be read back with its id, and only with a valid one', async () => {
    const consentId = id();
    await save(consentId, choices(false, true, false));
    const res = await request(app).get(`/api/v1/consent/${consentId}`);
    assert.deepEqual([res.status, res.body.consent.analytics, res.body.consent.functional], [200, true, false]);
    assert.equal((await request(app).get(`/api/v1/consent/${id()}`)).status, 404);
    assert.equal((await request(app).get('/api/v1/consent/not-a-uuid')).status, 404);
  });

  it('refuses anything but the four choices, a random id and a version', async () => {
    const good = { consentId: id(), version: '2026-12', ...choices(true, true, true) };
    for (const [field, body] of [
      ['consentId', { ...good, consentId: 'abc' }],
      ['consentId', { ...good, consentId: { $ne: null } }],
      ['version', { ...good, version: '<script>' }],
      ['analytics', { ...good, analytics: 'yes' }],
      ['marketing', { ...good, marketing: undefined }],
      ['email', { ...good, email: 'someone@example.com' }],
      ['necessary', { ...good, necessary: false }],
    ] as const) {
      const res = await request(app).post('/api/v1/consent').send(body);
      assert.equal(res.status, 400, field);
      assert.ok(res.body.errors[field], `${field}: ${JSON.stringify(res.body)}`);
    }
    assert.equal(await ConsentRecord.countDocuments(), 0);
  });
});

describe('analytics follow consent', () => {
  it('a guest search is counted, and the counting cookie set, only with consent', async () => {
    const denied = await request(app).post('/api/v1/search/events').set('X-Requested-With', 'XMLHttpRequest').send({ keyword: 'shoes' });
    assert.equal(denied.status, 202);
    assert.equal(denied.headers['set-cookie'], undefined, 'no guest cookie without consent');
    assert.equal(await SearchClaim.countDocuments(), 0);

    const granted = await request(app).post('/api/v1/search/events').set('X-Requested-With', 'XMLHttpRequest').set('X-Analytics-Consent', 'granted').send({ keyword: 'shoes' });
    assert.match(granted.headers['set-cookie']?.[0] ?? '', /^ss_guest=.*HttpOnly/i);
    assert.equal(await SearchClaim.countDocuments(), 1);
  });

  it('a signed-in search is saved to the history but counted only with consent', async () => {
    const res = await request(app).post('/api/v1/search/recent').set('Authorization', `Bearer ${customerToken}`).send({ keyword: 'lamp' });
    assert.deepEqual([res.status, res.body.searches.map((s: { keyword: string }) => s.keyword)], [200, ['lamp']]);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(await SearchClaim.countDocuments(), 0);
  });

  it('a store visit is counted only with consent', async () => {
    assert.equal((await request(app).post('/api/v1/stores/gadget-house/view').set('X-Requested-With', 'XMLHttpRequest')).status, 202);
    assert.equal(await StoreVisit.countDocuments(), 0);
    await request(app).post('/api/v1/stores/gadget-house/view').set('X-Requested-With', 'XMLHttpRequest').set('X-Analytics-Consent', 'granted');
    assert.equal(await StoreVisit.countDocuments(), 1);
  });

  it('withdrawing analytics removes the counting cookie', async () => {
    const res = await save(id(), choices(true, false, true), '2026-12', 'ss_guest=abc.def');
    assert.match(res.headers['set-cookie']?.[0] ?? '', /^ss_guest=;.*Expires=Thu, 01 Jan 1970/i);
    const kept = await save(id(), choices(true, true, true), '2026-12', 'ss_guest=abc.def');
    assert.equal(kept.headers['set-cookie'], undefined);
  });
});

describe('admin', () => {
  beforeEach(async () => {
    await save(id(), choices(true, true, true), '2026-11');
    await save(id(), choices(true, true, true));
    await save(id(), choices(false, false, false));
    await save(id(), choices(true, true, false));
    const changed = id();
    await save(changed, choices(false, false, false));
    await save(changed, choices(false, true, true));
  });

  it('sees real totals', async () => {
    const res = await admin('/stats');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.stats, {
      total: 5,
      acceptedAll: 2,
      rejectedOptional: 1,
      customized: 2,
      functionalEnabled: 3,
      analyticsEnabled: 4,
      marketingEnabled: 3,
      byVersion: [
        { version: '2026-12', count: 4 },
        { version: '2026-11', count: 1 },
      ],
    });
  });

  it('lists anonymous records with filters, sorting and pages', async () => {
    const all = await admin('');
    assert.equal(all.status, 200);
    assert.equal(all.body.total, 5);
    const row: AdminConsentRecord = all.body.records[0];
    assert.deepEqual(Object.keys(row).sort(), ['analytics', 'changes', 'consentedAt', 'createdAt', 'functional', 'idPrefix', 'marketing', 'status', 'version']);
    assert.equal(row.idPrefix.length, 8, 'never the whole id');
    assert.equal(row.changes, 1, 'the newest decision is the changed one');

    assert.equal((await admin('?status=rejected_optional')).body.total, 1);
    assert.equal((await admin('?status=customized&granted=analytics')).body.total, 2);
    assert.equal((await admin('?denied=marketing')).body.total, 2);
    assert.equal((await admin('?version=2026-11')).body.total, 1);
    assert.equal((await admin('?granted=marketing&denied=marketing')).body.total, 0);
    const prefix = row.idPrefix.slice(0, 6);
    assert.ok((await admin(`?search=${prefix}`)).body.records.some((r: AdminConsentRecord) => r.idPrefix === row.idPrefix));

    const oldest = await admin('?sortBy=createdAt&sortOrder=asc&limit=10');
    assert.equal(oldest.body.records[0].version, '2026-11');
    const page2 = await admin('?limit=10&page=1');
    assert.equal(page2.body.pages, 1);
    for (const bad of ['?status=x', '?limit=7', '?search=zz', '?search=ab', '?granted=necessary', '?sortBy=consentId']) assert.equal((await admin(bad)).status, 400, bad);
  });

  it('is for admins only', async () => {
    assert.equal((await request(app).get('/api/v1/admin/consent')).status, 401);
    assert.equal((await request(app).get('/api/v1/admin/consent/stats')).status, 401);
    assert.equal((await admin('', customerToken)).status, 403);
    assert.equal((await admin('/stats', customerToken)).status, 403);
  });
});
