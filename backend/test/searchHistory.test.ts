// Recent searches (per account) and popular searches (docs/SEARCH.md).
//
//   npm test
//
// In-memory MongoDB.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { PopularSearch, RecentSearch } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: '100000',
  SEARCH_EVENT_RATE_LIMIT: '100000',
  RECENT_SEARCH_RATE_LIMIT: '100000',
  POPULAR_SEARCH_CACHE_SECONDS: '0',
});
delete process.env.CLIENT_URL;

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: RecentSearchModel } = await import('../src/models/RecentSearch.ts');
const { default: SearchAnalytics } = await import('../src/models/SearchAnalytics.ts');
const { default: SearchClaim } = await import('../src/models/SearchClaim.ts');
const { addSearch } = await import('../src/services/popularSearches.ts');

// ---------- Helpers ----------

const PASSWORD = 'Secret123';
const DAY = 86_400_000;
const tokens = { a: '', b: '' };
type Who = keyof typeof tokens;

// These visitors allowed analytics, so their searches are counted (docs/COOKIE_CONSENT.md; without: test/consent.test.ts).
const call = (method: 'get' | 'post' | 'delete', url: string, who?: Who) => {
  const req = request(app)[method](`/api/v1/search${url}`).set('X-Analytics-Consent', 'granted');
  return who ? req.set('Authorization', `Bearer ${tokens[who]}`) : req;
};
const recent = async (who: Who): Promise<RecentSearch[]> => {
  const res = await call('get', '/recent', who);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.searches;
};
const words = (list: { keyword: string }[]) => list.map((s) => s.keyword);
const search = async (who: Who, keyword: string) => {
  const res = await call('post', '/recent', who).send({ keyword });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.searches as RecentSearch[];
};
/** A guest's search. `cookie`: the one an earlier search gave. Returns the cookie. */
const guestSearch = async (keyword: string, cookie = '') => {
  const req = call('post', '/events').set('X-Requested-With', 'XMLHttpRequest');
  if (cookie) req.set('Cookie', cookie);
  const res = await req.send({ keyword });
  assert.equal(res.status, 202, JSON.stringify(res.body));
  return (res.headers['set-cookie']?.[0] ?? '').split(';')[0] || cookie;
};
const popular = async (query = ''): Promise<string[]> => {
  const res = await call('get', `/popular${query}`);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return words(res.body.searches as PopularSearch[]);
};
const count = async (normalizedKeyword: string) => (await SearchAnalytics.findOne({ normalizedKeyword }).lean())?.searchCount ?? 0;
/** Signed-in searches are counted just after the answer. */
const counted = async (keyword: string, expected: number) => {
  for (let i = 0; i < 100 && (await count(keyword)) !== expected; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(await count(keyword), expected);
};

// ---------- Setup ----------

let mongod: MongoMemoryServer;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Product, User, RecentSearchModel, SearchAnalytics, SearchClaim].map((m) => (m as mongoose.Model<unknown>).init()));
  await User.create(Object.keys(tokens).map((who) => ({ name: 'Some User', email: `${who}@example.com`, password: PASSWORD, isEmailVerified: true })));
  for (const who of Object.keys(tokens) as Who[]) {
    const res = await request(app).post('/api/v1/auth/login').send({ email: `${who}@example.com`, password: PASSWORD });
    tokens[who] = res.body.data.accessToken;
  }
  const names = ['Wireless Headphones', 'Samsung Galaxy', 'Running Shoes', 'Desk Lamp $price'];
  await Product.create(names.map((title) => ({ title, brand: 'Generic', category: 'phones', price: 100, stock: 5, image: 'https://example.com/p.jpg' })));
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await new Promise((r) => setTimeout(r, 50)); // counting left over from the test before
  await Promise.all([RecentSearchModel, SearchAnalytics, SearchClaim].map((m) => (m as mongoose.Model<unknown>).deleteMany({})));
});

// ---------- Recent ----------

describe('recent searches', () => {
  it('are saved per account, newest first, with only what the page needs', async () => {
    await search('a', 'Wireless Headphones');
    await search('a', 'shoes');
    const list = await recent('a');
    assert.deepEqual(words(list), ['shoes', 'Wireless Headphones']);
    assert.deepEqual(Object.keys(list[0]).sort(), ['id', 'keyword', 'searchedAt']);
  });

  it('move up instead of repeating, whatever the capitals and spaces', async () => {
    await search('a', 'Wireless Headphones');
    await search('a', 'shoes');
    assert.deepEqual(words(await search('a', '  wireless   HEADPHONES ')), ['wireless HEADPHONES', 'shoes']);
    assert.equal(await RecentSearchModel.countDocuments(), 2);
  });

  it('never repeat with requests at the same moment', async () => {
    await Promise.all(Array.from({ length: 8 }, () => search('a', 'shoes')));
    assert.deepEqual(words(await recent('a')), ['shoes']);
  });

  it('keep the last 8', async () => {
    for (let i = 1; i <= 10; i++) await search('a', `term ${i}`);
    assert.deepEqual(words(await recent('a')), [10, 9, 8, 7, 6, 5, 4, 3].map((i) => `term ${i}`));
    assert.equal(await RecentSearchModel.countDocuments(), 8);
  });

  it('are removed one by one, or all together', async () => {
    await search('a', 'one 1');
    await search('a', 'two 2');
    const [two] = await search('b', 'two 2');
    const [, one] = await recent('a');
    let res = await call('delete', `/recent/${one.id}`, 'a');
    assert.deepEqual(words(res.body.searches), ['two 2']);
    res = await call('delete', `/recent/${one.id}`, 'a');
    assert.equal(res.status, 200, 'removing it again is harmless');
    res = await call('delete', '/recent/clear', 'a');
    assert.deepEqual(res.body.searches, []);
    assert.deepEqual(await recent('a'), []);
    assert.deepEqual((await recent('b'))[0].id, two.id, 'the other account keeps its own');
  });

  it('cannot be read or removed by anyone else', async () => {
    const [mine] = await search('a', 'my secret');
    assert.deepEqual(await recent('b'), []);
    const res = await call('delete', `/recent/${mine.id}`, 'b');
    assert.deepEqual(res.body.searches, []);
    assert.deepEqual(words(await recent('a')), ['my secret']);
  });

  it('need a sign-in', async () => {
    const id = 'f'.repeat(24);
    for (const [method, url] of [['get', '/recent'], ['post', '/recent'], ['post', '/recent/merge'], ['delete', `/recent/${id}`], ['delete', '/recent/clear']] as const) {
      const res = await call(method, url);
      assert.equal(res.status, 401, url);
      assert.equal(res.body.code, 'NO_TOKEN');
    }
  });

  it('take in the searches made before signing in, without repeats and without counting them again', async () => {
    await search('a', 'old one');
    await search('a', 'SHOES');
    const res = await call('post', '/recent/merge', 'a').send({ keywords: ['lamp', 'shoes', 'Lamp', '', 'x', 7, null, { $gt: '' }] });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(words(res.body.searches), ['lamp', 'shoes', 'old one']);
    assert.equal(await count('lamp'), 0);
    assert.equal((await call('post', '/recent/merge', 'a').send({ keywords: [] })).status, 200);
  });

  it('refuse what is not a search', async () => {
    const userId = new mongoose.Types.ObjectId().toString();
    for (const body of [{}, { keyword: '' }, { keyword: ' x ' }, { keyword: { $ne: null } }, { keyword: ['shoes'] }, { keyword: 'shoes', userId }]) {
      const res = await call('post', '/recent', 'a').send(body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.body.code, 'VALIDATION_ERROR');
    }
    assert.equal((await call('delete', '/recent/not-an-id', 'a')).status, 400);
    assert.equal((await call('post', '/recent/merge', 'a').send({ keywords: 'shoes' })).status, 400);
    assert.deepEqual(await recent('a'), []);
  });

  it('keep odd text as text', async () => {
    await search('a', '$price <b>{x}</b>');
    await search('a', `null\u0000byte ${'x'.repeat(200)}`);
    const list = words(await recent('a'));
    assert.equal(list[1], '$price <b>{x}</b>');
    assert.equal(list[0].length, 80);
    assert.ok(list[0].startsWith('null byte x'));
  });
});

// ---------- Popular ----------

describe('popular searches', () => {
  it('are empty until someone searches', async () => {
    assert.deepEqual(await popular(), []);
  });

  it('count accounts and guests together, most searched first', async () => {
    await search('a', 'Shoes');
    await counted('shoes', 1);
    await search('b', 'shoes ');
    await counted('shoes', 2);
    await guestSearch('SHOES');
    await guestSearch('headphones');
    await guestSearch('headphones');
    await guestSearch('samsung');
    assert.equal(await count('shoes'), 3);
    assert.deepEqual(await popular(), ['Shoes', 'headphones', 'samsung']);
    assert.deepEqual(await popular('?limit=1'), ['Shoes']);
  });

  it('count one person once, however often they search', async () => {
    for (let i = 0; i < 4; i++) await search('a', i % 2 ? 'SHOES' : 'shoes');
    await counted('shoes', 1);
    const cookie = await guestSearch('headphones');
    assert.match(cookie, /^ss_guest=/);
    for (let i = 0; i < 4; i++) await guestSearch('headphones', cookie);
    assert.equal(await count('headphones'), 1);
  });

  it('don’t trust a guest id the browser made up, and stop at 10 guests of one network', async () => {
    const fresh = await guestSearch('shoes', 'ss_guest=somebody.else');
    assert.notEqual(fresh, 'ss_guest=somebody.else');
    for (let i = 0; i < 15; i++) await guestSearch('shoes', `ss_guest=fake${i}`);
    assert.equal(await count('shoes'), 10);
    const res = await call('post', '/events').set('X-Requested-With', 'XMLHttpRequest').send({ keyword: 'shoes', userId: 'f'.repeat(24) });
    assert.equal(res.status, 400);
  });

  it('are not counted for another website', async () => {
    assert.equal((await call('post', '/events').send({ keyword: 'shoes' })).status, 403);
    assert.equal(await count('shoes'), 0);
  });

  it('leave out searches that find nothing, now or any more', async () => {
    await guestSearch('01712345678 my phone number');
    assert.equal(await SearchAnalytics.countDocuments(), 0);
    await addSearch('discontinued gadget');
    await addSearch('shoes');
    assert.deepEqual(await popular(), ['shoes']);
  });

  it('rank recent searches above old ones, and equal ages by how many', async () => {
    const now = Date.now();
    for (let i = 0; i < 6; i++) await addSearch('headphones', new Date(now - 60 * DAY));
    for (let i = 0; i < 2; i++) await addSearch('samsung', new Date(now - i * 1000));
    for (let i = 0; i < 3; i++) await addSearch('shoes', new Date(now - i * 1000));
    assert.deepEqual(await popular(), ['shoes', 'samsung', 'headphones']);
    assert.equal(await count('headphones'), 6);
  });

  it('count searches at the same moment, each one', async () => {
    await Promise.all(Array.from({ length: 10 }, () => addSearch('shoes')));
    const doc = await SearchAnalytics.findOne({ normalizedKeyword: 'shoes' }).lean();
    assert.equal(doc?.searchCount, 10);
    assert.ok(Math.abs(doc!.trendScore - Date.now() / (14 * DAY) - Math.log2(10)) < 0.001);
  });

  it('store a term that looks like a database field as text', async () => {
    await guestSearch('$price');
    assert.deepEqual(await popular(), ['$price']);
  });

  it('store nothing that says who searched', async () => {
    await search('a', 'shoes');
    await guestSearch('shoes');
    await counted('shoes', 2);
    const stored = JSON.stringify([await SearchClaim.find().lean(), await SearchAnalytics.find().lean()]);
    const user = await User.findOne({ email: 'a@example.com' }).lean();
    assert.ok(!stored.includes(String(user!._id)));
    assert.ok(!stored.includes('127.0.0.1'));
  });
});
