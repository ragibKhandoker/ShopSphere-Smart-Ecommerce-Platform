// Product recommendations (docs/RECOMMENDATIONS.md): Frequently Bought Together from real orders with a
// related-products fallback, Similar Products by weighted score, Customers Also Bought, the combined page
// endpoint without repeats, checking products before they go in the cart, validation and caching.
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
  LOGIN_GUESS_DAILY_LIMIT: '100000',
  RATE_LIMIT_MAX_REQUESTS: '100000',
  PRODUCT_WRITE_RATE_LIMIT: '100000',
  RECOMMENDATION_CACHE_SECONDS: '0',
});
for (const name of ['CLIENT_URL', 'JWT_SECRET', 'FBT_MIN_ORDERS', 'ALSO_BOUGHT_MIN_CUSTOMERS', 'SIMILAR_MIN_SCORE', 'SIMILAR_WEIGHTS', 'RATE_LIMIT_STORE']) {
  delete process.env[name];
}

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Category } = await import('../src/models/Category.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Order } = await import('../src/models/Order.ts');
const { clearRecommendationCache } = await import('../src/services/recommendations.ts');

const PASSWORD = 'Secret123';
let mongod: MongoMemoryServer;
type Id = mongoose.Types.ObjectId;
const users: Record<string, Id> = {};

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([User, Category, Product, Order].map((m) => (m as mongoose.Model<unknown>).init()));
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  clearRecommendationCache();
  process.env.RECOMMENDATION_CACHE_SECONDS = '0';
  await Promise.all([User, Category, Product, Order].map((m) => (m as mongoose.Model<unknown>).deleteMany({})));
  // Electronics > Smartphones, Phone accessories, Audio;  Fashion > Shoes
  const electronics = await Category.create({ name: 'Electronics', slug: 'electronics' });
  const fashion = await Category.create({ name: 'Fashion', slug: 'fashion' });
  for (const [slug, name, parent] of [
    ['phones', 'Smartphones', electronics],
    ['accessories', 'Phone accessories', electronics],
    ['audio', 'Audio', electronics],
    ['shoes', 'Shoes', fashion],
  ] as const) {
    await Category.create({ name, slug, parentId: parent._id });
  }
  for (const name of ['ana', 'bilal', 'chandni', 'dipu']) {
    users[name] = (await User.create({ name: `${name} Customer`, email: `${name}@example.com`, password: PASSWORD, role: 'customer', isEmailVerified: true }))._id;
  }
});

// ---------- Helpers ----------

let n = 0;
const product = async (fields: Record<string, unknown> = {}) => {
  n += 1;
  const doc = await Product.create({ title: `Product ${n}`, brand: 'Acme', category: 'phones', price: 1000, stock: 10, image: `https://images.example.com/${n}.jpg`, ...fields });
  return doc._id as Id;
};

let seq = 0;
/** An order straight in the database, one part for ShopSphere's own products. */
const order = async (user: Id, lines: (Id | [Id, number, number?])[], extra: Record<string, unknown> = {}, partStatus = 'delivered') => {
  seq += 1;
  await Order.collection.insertOne({
    orderNumber: `SS-REC-${seq}`,
    user,
    items: lines.map((l) => {
      const [id, quantity = 1, cancelledQuantity] = Array.isArray(l) ? l : [l];
      return { product: id, title: 'Item', price: 100, quantity, ...(cancelledQuantity && { cancelledQuantity }), image: '' };
    }),
    shippingAddress: { fullName: 'A', phone: '01712345678', street: '1 Road', city: 'Dhaka', state: 'Dhaka', postalCode: '1205', country: 'Bangladesh' },
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    itemsTotal: 100,
    shippingFee: 60,
    total: 160,
    status: partStatus === 'cancelled' ? 'cancelled' : partStatus === 'delivered' ? 'delivered' : 'placed',
    statusHistory: [],
    fulfillments: [{ _id: new mongoose.Types.ObjectId(), shopName: 'ShopSphere', status: partStatus, subtotal: 100, statusHistory: [] }],
    cancellations: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    ...extra,
  });
};

const get = (path: string) => request(app).get(`/api/v1/recommendations${path}`);
type Item = { product: { id: string; title: string; price: number }; score: number; reason: string; count?: number; basis?: string };
const titles = (items: Item[]) => items.map((i) => i.product.title);

/** A phone with its usual companions, and products that must never be companions. */
const phoneStore = async () => {
  const phone = await product({ title: 'Galaxy Phone', brand: 'Samsung', category: 'phones', price: 60000, tags: ['android', '5g'] });
  const charger = await product({ title: '25W Fast Charger', brand: 'Samsung', category: 'accessories', price: 1500, tags: ['charger'] });
  const cover = await product({ title: 'Protective Case', brand: 'Spigen', category: 'accessories', price: 900 });
  const glass = await product({ title: 'Tempered Glass', brand: 'Generic', category: 'accessories', price: 300 });
  return { phone, charger, cover, glass };
};

// ---------- Frequently Bought Together ----------

describe('Frequently Bought Together', () => {
  it('ranks products by the orders they share with this one, from orders that went ahead', async () => {
    const { phone, charger, cover, glass } = await phoneStore();
    for (const u of ['ana', 'bilal', 'chandni']) await order(users[u], [phone, charger]);
    for (const u of ['ana', 'dipu']) await order(users[u], [phone, cover, [cover, 1]]);
    await order(users.ana, [phone, glass]); // once: below FBT_MIN_ORDERS (2)
    // These never count: a cancelled order, a cancelled part, a failed payment, a line cancelled in full.
    for (let i = 0; i < 4; i++) await order(users.bilal, [phone, glass], {}, 'cancelled');
    for (let i = 0; i < 4; i++) await order(users.bilal, [phone, glass], { paymentStatus: 'failed' });
    for (let i = 0; i < 4; i++) await order(users.bilal, [phone, [glass, 2, 2]]);

    const res = await get(`/${phone}/frequently-bought-together`);
    assert.equal(res.status, 200);
    assert.equal(res.body.product.title, 'Galaxy Phone');
    const items = res.body.items as Item[];
    assert.deepEqual(titles(items).slice(0, 2), ['25W Fast Charger', 'Protective Case']);
    assert.deepEqual(items.slice(0, 2).map((i) => [i.count, i.basis]), [[3, 'history'], [2, 'history']]);
    assert.equal(items[0].reason, 'Bought together in 3 orders');
    assert.equal(items[1].count, 2, 'a product twice in one order is one co-purchase');
    assert.ok(!titles(items).includes('Galaxy Phone'), 'never the product itself');
    assert.equal(new Set(titles(items)).size, items.length, 'no product twice');
    assert.ok(items.length <= 3);
  });

  it('leaves out companions that can’t be bought now', async () => {
    const { phone, charger, cover } = await phoneStore();
    const gone = await product({ title: 'Archived Cable', category: 'accessories', status: 'archived', price: 200 });
    for (const u of ['ana', 'bilal']) await order(users[u], [phone, charger, cover, gone]);
    await Product.updateOne({ _id: charger }, { $set: { stock: 0 } });
    await Product.updateOne({ _id: cover }, { $set: { isActive: false } });
    const items = (await get(`/${phone}/frequently-bought-together`)).body.items as Item[];
    for (const t of ['25W Fast Charger', 'Protective Case', 'Archived Cable']) assert.ok(!titles(items).includes(t), t);
    assert.ok(items.every((i) => i.basis === 'related'));
  });

  it('without enough orders, suggests related products that go with it, and says so', async () => {
    const { phone } = await phoneStore();
    await product({ title: 'Another Phone', brand: 'Nokia', category: 'phones', price: 55000 });
    await product({ title: 'Running Shoes', brand: 'Nike', category: 'shoes', price: 800 });
    const res = await get(`/${phone}/frequently-bought-together`);
    assert.equal(res.body.basis, 'related');
    const items = res.body.items as Item[];
    assert.equal(items.length, 3, 'never an empty section just because there are no orders');
    // The same brand's accessory first; cheaper accessories next; not another phone, not shoes.
    assert.equal(items[0].product.title, '25W Fast Charger');
    assert.match(items[0].reason, /Same brand: Samsung/);
    assert.ok(!titles(items).includes('Another Phone'));
    assert.ok(!titles(items).includes('Running Shoes'));
    assert.ok(items.every((i) => i.basis === 'related' && i.count === undefined));
  });

  it('tops up order history with related products: mixed', async () => {
    const { phone, glass } = await phoneStore();
    for (const u of ['ana', 'bilal']) await order(users[u], [phone, glass]);
    const res = await get(`/${phone}/frequently-bought-together`);
    assert.equal(res.body.basis, 'mixed');
    assert.equal(res.body.items[0].product.title, 'Tempered Glass');
    assert.equal(res.body.items.length, 3);
  });
});

// ---------- Similar Products ----------

describe('Similar Products', () => {
  it('scores category, sub-category, tags, price, brand and attributes; the product itself never', async () => {
    const shoe = await product({ title: 'Air Max Running Shoes', brand: 'Nike', category: 'shoes', price: 9000, tags: ['running', 'sneakers'], highlights: ['Cushioned running sole'] });
    await product({ title: 'Ultraboost Running Shoes', brand: 'Adidas', category: 'shoes', price: 10000, tags: ['running', 'sneakers'], highlights: ['Responsive running sole'] });
    await product({ title: 'Revolution Shoes', brand: 'Nike', category: 'shoes', price: 4000, tags: ['sneakers'] });
    await product({ title: 'Classic Loafers', brand: 'Bata', category: 'shoes', price: 30000 });
    await product({ title: 'Galaxy Phone', brand: 'Samsung', category: 'phones', price: 9000 });
    await product({ title: 'Draft Shoes', brand: 'Nike', category: 'shoes', price: 9000, tags: ['running'], status: 'draft' });
    await product({ title: 'Hidden Shoes', brand: 'Nike', category: 'shoes', price: 9000, tags: ['running'], visibility: 'unlisted' });

    const res = await get(`/${shoe}/similar`);
    assert.equal(res.status, 200);
    const items = res.body.items as Item[];
    assert.deepEqual(titles(items), ['Ultraboost Running Shoes', 'Revolution Shoes', 'Classic Loafers']);
    assert.ok(items.every((i, k) => i.score > 0 && i.score <= 100 && (k === 0 || items[k - 1].score >= i.score)));
    assert.match(items[0].reason, /Also in Shoes/);
    assert.match(items[0].reason, /Shares running, sneakers/);
    assert.match(items[1].reason, /Same brand/);
  });

  it('puts products that can be bought before ones that can’t', async () => {
    const shoe = await product({ title: 'Air Max', brand: 'Nike', category: 'shoes', price: 9000, tags: ['running'] });
    await product({ title: 'Twin, sold out', brand: 'Nike', category: 'shoes', price: 9000, tags: ['running'], stock: 0 });
    await product({ title: 'Plain shoe', brand: 'Bata', category: 'shoes', price: 9000 });
    assert.deepEqual(titles((await get(`/${shoe}/similar`)).body.items), ['Plain shoe', 'Twin, sold out']);
  });

  it('takes its weights from SIMILAR_WEIGHTS', async () => {
    const shoe = await product({ title: 'Air Max', brand: 'Nike', category: 'shoes', price: 9000 });
    await product({ title: 'Nike Phone Case', brand: 'Nike', category: 'phones', price: 300 });
    await product({ title: 'Loafers', brand: 'Bata', category: 'shoes', price: 9000 });
    assert.deepEqual(titles((await get(`/${shoe}/similar`)).body.items), ['Loafers']);
    process.env.SIMILAR_WEIGHTS = 'category=0,subcategory=0,brand=100,price=0';
    try {
      assert.deepEqual(titles((await get(`/${shoe}/similar`)).body.items), ['Nike Phone Case']);
    } finally {
      delete process.env.SIMILAR_WEIGHTS;
    }
  });
});

// ---------- Customers Also Bought, and all at once ----------

describe('Customers Also Bought and the product page', () => {
  it('counts the customers who bought this and also bought something else, in any order', async () => {
    const { phone, charger } = await phoneStore();
    const shoes = await product({ title: 'Running Shoes', brand: 'Nike', category: 'shoes', price: 800 });
    const watch = await product({ title: 'Smart Watch', brand: 'Acme', category: 'audio', price: 5000 });
    await order(users.ana, [phone]);
    await order(users.ana, [shoes, watch]);
    await order(users.bilal, [phone]);
    await order(users.bilal, [shoes]);
    await order(users.bilal, [shoes]);
    await order(users.chandni, [charger, watch]); // never bought the phone
    const items = (await get(`/${phone}/customers-also-bought`)).body.items as Item[];
    assert.deepEqual(titles(items), ['Running Shoes'], 'Smart Watch: one customer only (min 2)');
    assert.equal(items[0].count, 2);
    assert.equal(items[0].reason, 'Bought by 2 customers who bought this');
  });

  it('GET /:productId shows every section, a product in one section only, never the product itself', async () => {
    const { phone, charger } = await phoneStore();
    await product({ title: 'Other Phone', brand: 'Nokia', category: 'phones', price: 50000, tags: ['android'] });
    for (const u of ['ana', 'bilal']) {
      await order(users[u], [phone, charger]);
      await order(users[u], [charger]);
    }
    const res = await get(`/${phone}`);
    assert.equal(res.status, 200);
    const { frequentlyBoughtTogether: fbt, similar, customersAlsoBought } = res.body;
    assert.equal(fbt.items[0].product.title, '25W Fast Charger');
    const all = [...fbt.items, ...similar, ...customersAlsoBought].map((i: Item) => i.product.id);
    assert.equal(new Set(all).size, all.length, 'no product twice across sections');
    assert.ok(!all.includes(String(phone)));
    assert.ok(titles(similar).includes('Other Phone'));
    assert.ok(!titles(customersAlsoBought).includes('25W Fast Charger'), 'already shown above');
    assert.match(res.headers['cache-control'], /public, max-age=60/);
  });

  it('answers 404 for a product not in the shop and 400 for a bad id or limit', async () => {
    const draft = await product({ status: 'draft' });
    for (const path of [`/${draft}`, `/${new mongoose.Types.ObjectId()}/similar`, `/${draft}/frequently-bought-together`]) {
      const res = await get(path);
      assert.equal(res.status, 404, path);
      assert.equal(res.body.code, 'PRODUCT_NOT_FOUND');
    }
    assert.equal((await get('/not-an-id/similar')).status, 400);
    assert.equal((await get(`/${draft}/similar?limit=0`)).status, 400);
  });

  it('works on an empty store: empty sections, no errors', async () => {
    const only = await product();
    const res = await get(`/${only}`);
    assert.equal(res.status, 200);
    assert.deepEqual([res.body.frequentlyBoughtTogether.items, res.body.similar, res.body.customersAlsoBought], [[], [], []]);
  });
});

// ---------- Cart check ----------

describe('POST /api/v1/recommendations/cart-check', () => {
  const check = (body: object) => request(app).post('/api/v1/recommendations/cart-check').send(body);

  it('gives the price and stock from the database, and says what can’t be added', async () => {
    const ok = await product({ title: 'Charger', price: 1500, stock: 4 });
    const out = await product({ title: 'Sold out', stock: 0 });
    const soon = await product({ title: 'Soon', availability: 'coming_soon' });
    const hidden = await product({ title: 'Off', isActive: false });
    const missing = new mongoose.Types.ObjectId();
    const res = await check({ productIds: [String(ok), String(out), String(soon), String(hidden), String(missing), String(ok)] });
    assert.equal(res.status, 200);
    const items = res.body.items as { productId: string; product: { price: number; stock: number } | null; orderable: boolean; problem?: string }[];
    assert.equal(items.length, 5, 'the same product once');
    assert.deepEqual([items[0].orderable, items[0].product?.price, items[0].product?.stock], [true, 1500, 4]);
    assert.deepEqual(items.slice(1).map((i) => [i.orderable, i.problem]), [
      [false, 'Out of stock'],
      [false, 'This product isn’t on sale yet'],
      [false, 'This product is no longer available'],
      [false, 'This product is no longer available'],
    ]);
    assert.equal(items[3].product, null);
  });

  it('refuses prices from the browser, too many products and bad ids', async () => {
    const id = String(await product());
    assert.equal((await check({ productIds: [id], prices: { [id]: 1 } })).status, 400);
    assert.equal((await check({ productIds: [] })).status, 400);
    assert.equal((await check({ productIds: Array.from({ length: 11 }, () => id) })).status, 400);
    assert.equal((await check({ productIds: ['nope'] })).status, 400);
  });
});

// ---------- Caching ----------

describe('Caching', () => {
  it('keeps rankings for a while, but prices and stock are always read fresh', async () => {
    process.env.RECOMMENDATION_CACHE_SECONDS = '60';
    const { phone, charger } = await phoneStore();
    for (const u of ['ana', 'bilal']) await order(users[u], [phone, charger]);
    assert.equal((await get(`/${phone}/frequently-bought-together`)).body.items[0].product.title, '25W Fast Charger');
    await Product.updateOne({ _id: charger }, { $set: { price: 1200 } });
    const fresh = await get(`/${phone}/frequently-bought-together`);
    assert.equal(fresh.body.items[0].product.price, 1200, 'the current price, even from the cache');
    await Product.updateOne({ _id: charger }, { $set: { stock: 0 } });
    assert.ok(!titles((await get(`/${phone}/frequently-bought-together`)).body.items).includes('25W Fast Charger'));
  });

  it('works rankings out again after a product changes', async () => {
    process.env.RECOMMENDATION_CACHE_SECONDS = '60';
    await User.create({ name: 'Store Admin', email: 'admin@example.com', password: PASSWORD, role: 'admin', isEmailVerified: true });
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'admin@example.com', password: PASSWORD });
    const admin = login.body.data.accessToken as string;
    const shoe = await product({ title: 'Air Max', brand: 'Nike', category: 'shoes', price: 9000 });
    assert.deepEqual((await get(`/${shoe}/similar`)).body.items, []);
    const later = await product({ title: 'Loafers', brand: 'Bata', category: 'phones', price: 9000 });
    assert.deepEqual((await get(`/${shoe}/similar`)).body.items, [], 'still the cached ranking');
    const put = await request(app).put(`/api/v1/products/${later}`).set('Authorization', `Bearer ${admin}`).send({ category: 'shoes' });
    assert.equal(put.status, 200, JSON.stringify(put.body));
    assert.deepEqual(titles((await get(`/${shoe}/similar`)).body.items), ['Loafers']);
  });
});
