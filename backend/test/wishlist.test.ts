// Wishlist tests: saving and removing, one wishlist per account, sorting and paging, products that
// are sold out / off sale / deleted, and who may call the API.
//
//   npm test
//
// In-memory MongoDB.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: '100000',
  PRODUCT_WRITE_RATE_LIMIT: '100000',
  WISHLIST_WRITE_RATE_LIMIT: '100000',
  IMAGE_STORAGE_PROVIDER: 'local',
});
delete process.env.CLIENT_URL;

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Wishlist, MAX_WISHLIST_ITEMS } = await import('../src/models/Wishlist.ts');

// ---------- Helpers ----------

const PASSWORD = 'Secret123';
const tokens = { a: '', b: '', admin: '' };
type Who = keyof typeof tokens;

const call = (method: 'get' | 'post' | 'delete', url: string, who?: Who) => {
  const req = request(app)[method](`/api/v1/wishlist${url}`);
  return who ? req.set('Authorization', `Bearer ${tokens[who]}`) : req;
};
const login = async (who: Who) => {
  const res = await request(app).post('/api/v1/auth/login').send({ email: `${who}@example.com`, password: PASSWORD });
  tokens[who] = res.body.data.accessToken;
};
const product = async (title: string, extra: Record<string, unknown> = {}) =>
  (await Product.create({ title, brand: 'Generic', category: 'phones', price: 100, stock: 5, image: 'https://example.com/p.jpg', ...extra })).id as string;
const add = (who: Who, productId: unknown) => call('post', '/add', who).send({ productId });
const list = async (who: Who, query = '') => {
  const res = await call('get', query && `/?${query}`, who);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
};
const titles = (body: { items: { product: { title: string } }[] }) => body.items.map((i) => i.product.title);

// ---------- Setup ----------

let mongod: MongoMemoryServer;

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Product.init(), User.init(), Wishlist.init()]);
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

beforeEach(async () => {
  await Promise.all([Product, User, Wishlist].map((m) => (m as mongoose.Model<unknown>).deleteMany({})));
  await User.create([
    { name: 'User A', email: 'a@example.com', password: PASSWORD, isEmailVerified: true },
    { name: 'User B', email: 'b@example.com', password: PASSWORD, isEmailVerified: true },
    { name: 'Store Admin', email: 'admin@example.com', password: PASSWORD, isEmailVerified: true, role: 'admin' },
  ]);
  for (const who of Object.keys(tokens) as Who[]) await login(who);
});

// ---------- Saving and removing ----------

describe('saving and removing', () => {
  it('adds a product, with its details and the date', async () => {
    const id = await product('Galaxy Phone', { price: 900, oldPrice: 1000 });
    const res = await add('a', id);
    assert.equal(res.status, 201);
    assert.deepEqual([res.body.added, res.body.count], [true, 1]);

    const { items, total, pages } = await list('a');
    assert.deepEqual([total, pages, items.length], [1, 1, 1]);
    assert.equal(items[0].product.id, id);
    assert.equal(items[0].product.discount, 10);
    assert.equal(items[0].product.costPrice, undefined);
    assert.equal(items[0].status, 'available');
    assert.ok(Math.abs(Date.now() - Date.parse(items[0].addedAt)) < 10_000);
  });

  it('stores only the id and the date', async () => {
    await add('a', await product('Galaxy Phone'));
    const doc = await Wishlist.findOne().lean();
    assert.deepEqual(Object.keys(doc!.items[0]).sort(), ['addedAt', 'productId']);
  });

  it('never saves a product twice, even with requests at the same moment', async () => {
    const id = await product('Galaxy Phone');
    const results = await Promise.all(Array.from({ length: 8 }, () => add('a', id)));
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(results.filter((r) => r.status === 200).length, 7);
    assert.equal((await Wishlist.findOne().lean())!.items.length, 1);
    assert.equal(await Wishlist.countDocuments(), 1);
  });

  it('keeps different products added at the same moment', async () => {
    const ids = await Promise.all(Array.from({ length: 6 }, (_, i) => product(`Phone ${i}`)));
    await Promise.all(ids.map((id) => add('a', id)));
    assert.equal((await list('a')).total, 6);
  });

  it('removes a product; removing it again is harmless', async () => {
    const id = await product('Galaxy Phone');
    await add('a', id);
    const first = await call('delete', `/remove/${id}`, 'a');
    assert.deepEqual([first.status, first.body.removed, first.body.count], [200, true, 0]);
    const second = await call('delete', `/remove/${id}`, 'a');
    assert.deepEqual([second.status, second.body.removed], [200, false]);
  });

  it('answers count, check and ids', async () => {
    const [one, two, three] = [await product('One'), await product('Two'), await product('Three')];
    await add('a', one);
    await add('a', two);
    assert.equal((await call('get', '/count', 'a')).body.count, 2);
    assert.equal((await call('get', `/check/${one}`, 'a')).body.saved, true);
    assert.equal((await call('get', `/check/${three}`, 'a')).body.saved, false);
    assert.deepEqual((await call('get', '/ids', 'a')).body.productIds, [two, one]);
  });

  it('clears the whole wishlist', async () => {
    await add('a', await product('One'));
    await add('a', await product('Two'));
    assert.equal((await call('delete', '/clear', 'a')).status, 200);
    assert.equal((await list('a')).total, 0);
  });

  it('refuses bad ids, unknown products and products that are off sale', async () => {
    for (const bad of [undefined, '', 'abc', 123, { $ne: null }, ['x']]) {
      const res = await add('a', bad);
      assert.deepEqual([res.status, res.body.code], [400, 'INVALID_PRODUCT_ID']);
    }
    assert.equal((await call('delete', '/remove/abc', 'a')).status, 400);
    assert.equal((await call('get', '/check/abc', 'a')).status, 400);
    assert.equal((await add('a', new mongoose.Types.ObjectId().toString())).status, 404);
    assert.equal((await add('a', await product('Draft', { status: 'draft' }))).status, 404);
    assert.equal((await add('a', await product('Hidden', { isActive: false }))).status, 404);
  });

  it('stops at the limit', async () => {
    const user = await User.findOne({ email: 'a@example.com' });
    const saved = await Product.insertMany(
      Array.from({ length: MAX_WISHLIST_ITEMS }, (_, i) => ({ title: `P${i}`, slug: `p-${i}`, brand: 'X', category: 'phones', price: 1, image: 'https://example.com/p.jpg' })),
    );
    await Wishlist.create({ userId: user!._id, items: saved.map((p) => ({ productId: p._id })) });
    const res = await add('a', await product('One too many'));
    assert.deepEqual([res.status, res.body.code], [409, 'WISHLIST_FULL']);
    assert.equal((await add('a', saved[0].id)).status, 200);
    assert.equal((await call('get', '/count', 'a')).body.count, MAX_WISHLIST_ITEMS);
  });
});

// ---------- Accounts ----------

describe('one wishlist per account', () => {
  it('is still there after signing out and in again', async () => {
    const id = await product('Galaxy Phone');
    await add('a', id);
    await request(app).post('/api/v1/auth/logout-all').set('Authorization', `Bearer ${tokens.a}`).set('X-Requested-With', 'XMLHttpRequest');
    await login('a');
    assert.deepEqual(titles(await list('a')), ['Galaxy Phone']);
  });

  it('keeps accounts apart, whatever user id the client sends', async () => {
    const phone = await product('Galaxy Phone');
    const laptop = await product('Laptop');
    const a = (await User.findOne({ email: 'a@example.com' }))!.id;
    await add('a', phone);
    assert.equal((await call('post', '/add', 'b').send({ productId: laptop, userId: a })).status, 400);
    await call('post', `/add?userId=${a}`, 'b').send({ productId: laptop });

    assert.deepEqual(titles(await list('a')), ['Galaxy Phone']);
    assert.deepEqual(titles(await list('b', `userId=${a}`)), ['Laptop']);
    assert.equal((await call('delete', `/remove/${phone}?userId=${a}`, 'b')).body.removed, false);
    await call('delete', '/clear', 'b').send({ userId: a });
    assert.equal((await list('a')).total, 1);
  });

  it('refuses every route without a valid session', async () => {
    const id = await product('Galaxy Phone');
    const routes = [
      ['get', ''], ['get', '/ids'], ['get', '/count'], ['get', `/check/${id}`],
      ['post', '/add'], ['post', '/merge'], ['delete', `/remove/${id}`], ['delete', '/clear'],
    ] as const;
    for (const [method, url] of routes) {
      assert.equal((await call(method, url)).status, 401, `${method} ${url}`);
      assert.equal((await call(method, url).set('Authorization', 'Bearer nonsense')).status, 401);
    }
    assert.equal(await Wishlist.countDocuments(), 0);
  });

  it('merges products saved on a device before signing in', async () => {
    const [one, two, draft] = [await product('One'), await product('Two'), await product('Draft', { status: 'draft' })];
    await add('a', one);
    const res = await call('post', '/merge', 'a').send({ productIds: [one, two, two, draft, 'junk', 5] });
    assert.deepEqual([res.status, res.body.added, res.body.count], [200, 1, 2]);
    assert.deepEqual(res.body.productIds, [two, one]);
    assert.equal((await call('post', '/merge', 'a').send({ productIds: 'x' })).status, 400);
  });
});

// ---------- Sorting and paging ----------

describe('sorting and paging', () => {
  beforeEach(async () => {
    // Added in this order.
    for (const [title, extra] of [
      ['banana case', { price: 300, oldPrice: 400, rating: 4.1, reviews: 3 }], // 25 %
      ['Apple Phone', { price: 900, rating: 4.8, reviews: 9 }],
      ['cherry Laptop', { price: 500, oldPrice: 1000, rating: 4.8, reviews: 20 }], // 50 %
      ['Date Watch', { price: 100, oldPrice: 90 }], // not a discount, not rated
    ] as const) {
      await add('a', await product(title, extra));
      await new Promise((r) => setTimeout(r, 3));
    }
  });

  const cases: [string, string[]][] = [
    ['', ['Date Watch', 'cherry Laptop', 'Apple Phone', 'banana case']],
    ['sortBy=addedAt&sortOrder=desc', ['Date Watch', 'cherry Laptop', 'Apple Phone', 'banana case']],
    ['sortBy=addedAt&sortOrder=asc', ['banana case', 'Apple Phone', 'cherry Laptop', 'Date Watch']],
    ['sortBy=name&sortOrder=asc', ['Apple Phone', 'banana case', 'cherry Laptop', 'Date Watch']],
    ['sortBy=name&sortOrder=desc', ['Date Watch', 'cherry Laptop', 'banana case', 'Apple Phone']],
    ['sortBy=price&sortOrder=asc', ['Date Watch', 'banana case', 'cherry Laptop', 'Apple Phone']],
    ['sortBy=price&sortOrder=desc', ['Apple Phone', 'cherry Laptop', 'banana case', 'Date Watch']],
    ['sortBy=discount', ['cherry Laptop', 'banana case', 'Date Watch', 'Apple Phone']],
    ['sortBy=rating', ['cherry Laptop', 'Apple Phone', 'banana case', 'Date Watch']],
  ];
  for (const [query, expected] of cases) {
    it(query || 'newest first by default', async () => assert.deepEqual(titles(await list('a', query)), expected));
  }

  it('sorts the whole wishlist, then cuts it into pages', async () => {
    const one = await list('a', 'sortBy=price&sortOrder=asc&limit=3');
    const two = await list('a', 'sortBy=price&sortOrder=asc&limit=3&page=2');
    assert.deepEqual([one.total, one.pages, two.page], [4, 2, 2]);
    assert.deepEqual([...titles(one), ...titles(two)], ['Date Watch', 'banana case', 'cherry Laptop', 'Apple Phone']);
  });

  it('refuses unknown sort fields and directions', async () => {
    for (const q of ['sortBy=secret', 'sortBy=__proto__', 'sortOrder=up', 'sortBy=price&sortBy=name']) {
      const res = await call('get', `/?${q}`, 'a');
      assert.deepEqual([res.status, res.body.code], [400, 'INVALID_QUERY'], q);
    }
  });

  it('puts products without a price last, both ways', async () => {
    const id = await product('No Price');
    await add('a', id);
    await Product.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $unset: { price: 1, rating: 1 } });
    for (const q of ['sortBy=price&sortOrder=asc', 'sortBy=price&sortOrder=desc']) assert.equal(titles(await list('a', q)).at(-1), 'No Price');
    for (const q of ['sortBy=discount', 'sortBy=rating']) assert.equal((await list('a', q)).total, 5);
  });
});

// ---------- Products that change ----------

describe('products that change', () => {
  it('shows the current price and stock', async () => {
    const id = await product('Galaxy Phone');
    await add('a', id);
    await Product.updateOne({ _id: id }, { price: 80, stock: 0 });
    const { items } = await list('a');
    assert.deepEqual([items[0].product.price, items[0].status], [80, 'out_of_stock']);
  });

  it('marks products that can’t be ordered, and says little about ones taken off sale', async () => {
    const soon = await product('Soon', { availability: 'coming_soon' });
    const gone = await product('Gone', { price: 5 });
    await add('a', soon);
    await add('a', gone);
    await Product.updateOne({ _id: gone }, { status: 'archived' });
    const { items } = await list('a', 'sortBy=price&sortOrder=asc');
    assert.deepEqual(items.map((i: { status: string }) => i.status), ['coming_soon', 'unavailable']);
    assert.deepEqual(Object.keys(items[1].product).sort(), ['brand', 'id', 'image', 'title']);
  });

  it('drops a product from every wishlist when an admin deletes it', async () => {
    const id = await product('Galaxy Phone');
    const other = await product('Laptop');
    for (const who of ['a', 'b'] as const) {
      await add(who, id);
      await add(who, other);
    }
    const res = await request(app).delete(`/api/v1/products/${id}`).set('Authorization', `Bearer ${tokens.admin}`);
    assert.equal(res.status, 200);
    for (const doc of await Wishlist.find().lean()) assert.deepEqual(doc.items.map((i) => String(i.productId)), [other]);
  });

  it('copes with a product removed straight from the database', async () => {
    const id = await product('Galaxy Phone');
    await add('a', id);
    await add('a', await product('Laptop'));
    await Product.collection.deleteOne({ _id: new mongoose.Types.ObjectId(id) });
    const page = await list('a');
    assert.deepEqual([titles(page), page.total], [['Laptop'], 1]);
    assert.equal((await call('get', '/count', 'a')).body.count, 1);
    assert.equal((await Wishlist.findOne().lean())!.items.length, 1);
  });
});
