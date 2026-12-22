// Public stores: who can be opened, products, statistics, following, visits, reviews, and the seller's
// settings (docs/STORES.md).
//
//   npm test
//
// In-memory MongoDB; photos go to a temporary folder (IMAGE_STORAGE_PROVIDER=local).

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import zlib from 'node:zlib';
import type { OrderStatus, PaymentStatus, StoreReview, StoreStats } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'shopsphere-stores-'));
const UPLOAD_DIR = path.join(TMP, 'products');
const MANY = '100000';
Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: MANY,
  REGISTER_RATE_LIMIT: MANY,
  STORE_VIEW_RATE_LIMIT: MANY,
  STORE_FOLLOW_RATE_LIMIT: MANY,
  REVIEW_WRITE_RATE_LIMIT: MANY,
  SHOP_WRITE_RATE_LIMIT: MANY,
  STORE_STATS_CACHE_SECONDS: '0',
  IMAGE_STORAGE_PROVIDER: 'local',
  LOCAL_UPLOAD_DIR: UPLOAD_DIR,
  MAX_IMAGE_SIZE_MB: '0.05',
});
delete process.env.CLIENT_URL;

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { newFulfillments } = await import('../src/services/fulfillments.ts');
const { default: Product } = await import('../src/models/Product.js');
const { default: Category } = await import('../src/models/Category.js');
const { default: Order } = await import('../src/models/Order.ts');
const { default: Review } = await import('../src/models/Review.ts');
const { default: StoreFollow } = await import('../src/models/StoreFollow.ts');
const { StoreDailyViews, StoreVisit } = await import('../src/models/StoreVisit.ts');

// ---------- Helpers ----------

const PASSWORD = 'Secret123';
const tokens = { gadget: '', fashion: '', pending: '', rahim: '', karim: '', admin: '' };
const ids = {} as Record<Who, mongoose.Types.ObjectId>;
type Who = keyof typeof tokens;
type Method = 'get' | 'post' | 'put' | 'delete';

const call = (method: Method, url: string, who?: Who) => {
  const req = request(app)[method](`/api/v1${url}`).set('X-Requested-With', 'XMLHttpRequest');
  return who ? req.set('Authorization', `Bearer ${tokens[who]}`) : req;
};
const ok = async (method: Method, url: string, who?: Who, body?: object) => {
  const req = call(method, url, who);
  const res = await (body ? req.send(body) : req);
  assert.ok(res.status < 300, `${method} ${url}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
const refused = async (status: number, code: string, method: Method, url: string, who?: Who, body?: object) => {
  const req = call(method, url, who);
  const res = await (body ? req.send(body) : req);
  assert.deepEqual([res.status, res.body.code, res.body.success], [status, code, false], JSON.stringify(res.body));
  return res.body;
};

const stats = async (slug = 'gadget-house'): Promise<StoreStats> => (await ok('get', `/stores/${slug}/stats`)).stats;
const titles = async (query = '', slug = 'gadget-house'): Promise<string[]> =>
  (await ok('get', `/stores/${slug}/products${query}`)).products.map((p: { title: string }) => p.title);

const product = (title: string, seller: Who | null, extra: Record<string, unknown> = {}) =>
  Product.create({
    title,
    brand: 'Generic',
    category: 'phones',
    price: 100,
    stock: 5,
    image: 'https://example.com/p.jpg',
    ...(seller && { seller: ids[seller] }),
    ...extra,
  });

let orderNumber = 0;
type Line = { product: { _id: unknown; title: string; seller?: unknown }; quantity?: number };
const order = (who: Who, lines: Line[], extra: { status?: OrderStatus; paymentStatus?: PaymentStatus } = {}) => {
  const items = lines.map(({ product: p, quantity = 1 }) => ({ product: p._id, title: p.title, price: 100, quantity, seller: p.seller, image: 'https://example.com/p.jpg' }));
  return Order.create({
    orderNumber: `SS-${(orderNumber += 1)}`,
    user: ids[who],
    items,
    fulfillments: newFulfillments({ items: items as never, customer: ids[who], status: extra.status ?? 'delivered' }),
    shippingAddress: { fullName: 'A', phone: '01712345678', street: 's', city: 'Dhaka', state: 'Dhaka', postalCode: '1200', country: 'Bangladesh' },
    paymentMethod: 'cod',
    itemsTotal: 100,
    shippingFee: 60,
    total: 160,
    status: 'delivered',
    paymentStatus: 'paid',
    ...extra,
  });
};

const shop = { shopName: 'Gadget House', businessType: 'individual', description: 'All gadgets' };

/** A real PNG of one colour. `pad`: extra bytes after it. */
const png = (width = 40, pad = 0) => {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([size, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(30, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(Buffer.alloc((width * 3 + 1) * 30))),
    chunk('IEND', Buffer.alloc(0)),
    Buffer.alloc(pad),
  ]);
};
const uploadPhoto = (photo: string, who: Who, file = png(), filename = 'a.png', contentType = 'image/png') =>
  call('put', `/seller/shop/photos/${photo}`, who).attach('images', file, { filename, contentType });

// ---------- Setup ----------

let mongod: MongoMemoryServer;

const sellerData = (shopName: string, slug: string, status: string) => ({ shopName, slug, businessType: 'individual', status, appliedAt: new Date() });
const people: Record<Who, Record<string, unknown>> = {
  gadget: { name: 'Gazi Seller', phone: '01711111111', role: 'seller', seller: sellerData('Gadget House', 'gadget-house', 'approved') },
  fashion: { name: 'Farah Seller', phone: '01722222222', role: 'seller', seller: sellerData('Fashion Point', 'fashion-point', 'approved') },
  pending: { name: 'Pia Seller', phone: '01733333333', role: 'seller', seller: sellerData('New Shop', 'new-shop', 'pending') },
  rahim: { name: 'Rahim Ahmed Khan' },
  karim: { name: 'Karim' },
  admin: { name: 'Admin User', role: 'admin' },
};
const WHO = Object.keys(people) as Who[];

const ALL = [User, Product, Category, Order, Review, StoreFollow, StoreVisit, StoreDailyViews] as unknown as mongoose.Model<unknown>[];

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all(ALL.map((m) => m.init()));
  for (const who of WHO) {
    const user = await User.create({ email: `${who}@example.com`, password: PASSWORD, isEmailVerified: true, ...people[who] });
    ids[who] = user._id as mongoose.Types.ObjectId;
    const res = await request(app).post('/api/v1/auth/login').send({ email: `${who}@example.com`, password: PASSWORD });
    tokens[who] = res.body.data.accessToken;
  }
  await Category.create([
    { name: 'Phones', slug: 'phones' },
    { name: 'Fashion', slug: 'fashion' },
    { name: 'Secret', slug: 'secret', isActive: false },
  ]);
});

after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
  fs.rmSync(TMP, { recursive: true, force: true });
});

beforeEach(async () => {
  await Promise.all([Product, Order, Review, StoreFollow, StoreVisit, StoreDailyViews].map((m) => (m as unknown as mongoose.Model<unknown>).deleteMany({})));
  for (const who of ['gadget', 'fashion', 'pending'] as const) {
    await User.updateOne({ _id: ids[who] }, { $set: { seller: people[who].seller, isActive: true } });
  }
});

// ---------- The page ----------

describe('a public store', () => {
  it('shows the shop to everyone, and nothing of the account behind it', async () => {
    const { store } = await ok('get', '/stores/gadget-house');
    assert.equal(store.shopName, 'Gadget House');
    assert.equal(store.isVerified, true);
    assert.ok(store.memberSince);
    const text = JSON.stringify(store);
    for (const secret of ['gadget@example.com', '01711111111', 'Gazi', String(ids.gadget)]) assert.ok(!text.includes(secret), secret);
  });

  it('is a proper 404 when it does not exist, the address is malformed, or the shop is not approved', async () => {
    for (const slug of ['nobody', 'a--b', '-x', '%24ne', encodeURIComponent('a b'), 'x'.repeat(61), 'new-shop']) {
      await refused(404, 'STORE_NOT_FOUND', 'get', `/stores/${slug}`);
    }
    for (const part of ['stats', 'products', 'reviews']) await refused(404, 'STORE_NOT_FOUND', 'get', `/stores/new-shop/${part}`);
    await User.updateOne({ _id: ids.gadget }, { $set: { isActive: false } });
    await refused(404, 'STORE_NOT_FOUND', 'get', '/stores/gadget-house');
  });

  it('finds an address whatever its capitals, and one in Bangla', async () => {
    await ok('get', '/stores/Gadget-House');
    await ok('put', '/seller/shop', 'gadget', { ...shop, slug: 'গ্যাজেট-হাউস' });
    assert.equal((await ok('get', `/stores/${encodeURIComponent('গ্যাজেট-হাউস')}`)).store.slug, 'গ্যাজেট-হাউস');
  });
});

describe('a store’s products', () => {
  it('are its own listed ones only', async () => {
    await product('Mine', 'gadget');
    await product('Draft', 'gadget', { status: 'draft' });
    await product('Archived', 'gadget', { status: 'archived' });
    await product('Unlisted', 'gadget', { visibility: 'unlisted' });
    await product('Hidden', 'gadget', { isActive: false });
    await product('Another shop’s', 'fashion');
    await product('ShopSphere’s', null);
    assert.deepEqual(await titles(), ['Mine']);
    assert.equal((await stats()).products, 1);
  });

  it('can be searched, filtered and sorted', async () => {
    await product('Phone A', 'gadget', { price: 100, sold: 1, rating: 3, isFeatured: true });
    await product('Phone B', 'gadget', { price: 300, sold: 9, rating: 5 });
    await product('Shirt', 'gadget', { price: 200, sold: 5, rating: 4, category: 'fashion' });
    await product('Phone of another shop', 'fashion', { price: 1 });

    assert.deepEqual(await titles(), ['Phone A', 'Phone B', 'Shirt'], 'featured first, then best selling');
    assert.deepEqual((await titles('?search=phone')).sort(), ['Phone A', 'Phone B']);
    assert.deepEqual(await titles('?category=fashion'), ['Shirt']);
    assert.deepEqual(await titles('?minPrice=150&maxPrice=250'), ['Shirt']);
    assert.deepEqual(await titles('?sort=price_asc'), ['Phone A', 'Shirt', 'Phone B']);
    assert.deepEqual(await titles('?sort=price_desc'), ['Phone B', 'Shirt', 'Phone A']);
    assert.deepEqual(await titles('?sort=rating'), ['Phone B', 'Shirt', 'Phone A']);
    assert.deepEqual(await titles('?sort=popular'), ['Phone B', 'Shirt', 'Phone A']);
    assert.deepEqual(await titles('?sort=newest'), ['Shirt', 'Phone B', 'Phone A']);

    const { facets } = await ok('get', '/stores/gadget-house/products?facets=true');
    assert.deepEqual(facets.categories, [{ slug: 'fashion', count: 1 }, { slug: 'phones', count: 2 }]);
    assert.deepEqual(facets.price, { min: 100, max: 300 });
  });

  it('come in pages', async () => {
    for (let i = 1; i <= 5; i += 1) await product(`P${i}`, 'gadget', { price: i });
    const page = await ok('get', '/stores/gadget-house/products?sort=price_asc&limit=2&page=3');
    assert.deepEqual([page.products.map((p: { title: string }) => p.title), page.total, page.page, page.pages], [['P5'], 5, 3, 3]);
    await refused(400, 'INVALID_QUERY', 'get', '/stores/gadget-house/products?sort=cheap');
    await refused(400, 'INVALID_QUERY', 'get', '/stores/gadget-house/products?minPrice=abc');
    // Not a filter the API knows, so never one of the database's either.
    assert.equal((await titles('?minPrice[$gt]=999')).length, 5);
  });
});

// ---------- Statistics ----------

describe('statistics', () => {
  it('are all zero for a new store', async () => {
    assert.deepEqual(await stats(), { products: 0, sales: 0, rating: 0, reviews: 0, followers: 0, views: 0 });
  });

  it('count only this store’s units in delivered, paid orders as sales', async () => {
    const [mine, theirs] = [await product('Mine', 'gadget', { sold: 999 }), await product('Theirs', 'fashion')];
    await order('rahim', [{ product: mine, quantity: 2 }, { product: theirs, quantity: 7 }]);
    await order('karim', [{ product: mine, quantity: 3 }]);
    await order('rahim', [{ product: mine, quantity: 10 }], { status: 'cancelled', paymentStatus: 'pending' });
    await order('rahim', [{ product: mine, quantity: 10 }], { status: 'shipped', paymentStatus: 'pending' });
    await order('rahim', [{ product: mine, quantity: 10 }], { paymentStatus: 'pending' });
    await order('rahim', [{ product: mine, quantity: 10 }], { paymentStatus: 'refunded' });
    assert.equal((await stats()).sales, 5);
    assert.equal((await stats('fashion-point')).sales, 7);
  });

  it('are kept for a while when that is switched on, apart from the followers', async () => {
    process.env.STORE_STATS_CACHE_SECONDS = '60';
    try {
      const before = await stats('fashion-point');
      await product('New', 'fashion');
      await ok('post', '/stores/fashion-point/follow', 'rahim');
      const later = await stats('fashion-point');
      assert.deepEqual([later.products, later.followers], [before.products, 1]);
    } finally {
      process.env.STORE_STATS_CACHE_SECONDS = '0';
    }
    assert.equal((await stats('fashion-point')).products, 1);
  });

  it('can’t be set by the seller', async () => {
    for (const field of ['sales', 'rating', 'reviews', 'followers', 'views', 'status', 'nameKey', 'previousSlugs', 'logo']) {
      const { errors } = await refused(400, 'VALIDATION_ERROR', 'put', '/seller/shop', 'gadget', { ...shop, [field]: 5 });
      assert.ok(errors[field], field);
    }
  });
});

// ---------- Following ----------

describe('following', () => {
  it('needs a signed-in user', async () => {
    for (const method of ['get', 'post', 'delete'] as const) {
      assert.equal((await call(method, '/stores/gadget-house/follow')).status, 401);
    }
  });

  it('counts each follower once, also with requests at the same moment', async () => {
    const replies = await Promise.all(Array.from({ length: 6 }, () => ok('post', '/stores/gadget-house/follow', 'rahim')));
    assert.ok(replies.every((r) => r.following));
    assert.equal(await StoreFollow.countDocuments(), 1);
    assert.deepEqual(await ok('post', '/stores/gadget-house/follow', 'karim'), { success: true, following: true, followers: 2 });
    assert.equal((await stats()).followers, 2);
    await assert.rejects(StoreFollow.create({ user: ids.rahim, seller: ids.gadget }), /E11000/);
  });

  it('stays until they unfollow, and is per store', async () => {
    await ok('post', '/stores/gadget-house/follow', 'rahim');
    assert.equal((await ok('get', '/stores/gadget-house/follow', 'rahim')).following, true);
    assert.equal((await ok('get', '/stores/fashion-point/follow', 'rahim')).following, false);
    assert.equal((await ok('get', '/stores/gadget-house/follow', 'karim')).following, false);
    assert.deepEqual(await ok('delete', '/stores/gadget-house/follow', 'rahim'), { success: true, following: false, followers: 0 });
    assert.equal((await ok('delete', '/stores/gadget-house/follow', 'rahim')).followers, 0);
  });

  it('is refused for the seller’s own store; another seller may', async () => {
    await refused(403, 'OWN_STORE', 'post', '/stores/gadget-house/follow', 'gadget');
    assert.equal((await ok('post', '/stores/gadget-house/follow', 'fashion')).followers, 1);
    await refused(404, 'STORE_NOT_FOUND', 'post', '/stores/new-shop/follow', 'rahim');
  });
});

// ---------- Visits ----------

// The visitor allowed analytics (docs/COOKIE_CONSENT.md); without it nothing is counted (test/consent.test.ts).
const visit = async (who?: Who, cookie = '', slug = 'gadget-house') => {
  const req = call('post', `/stores/${slug}/view`, who).set('X-Analytics-Consent', 'granted');
  if (cookie) req.set('Cookie', cookie);
  const res = await req;
  assert.equal(res.status, 202, JSON.stringify(res.body));
  return (res.headers['set-cookie']?.[0] ?? '').split(';')[0] || cookie;
};

describe('visits', () => {
  it('count one per visitor in half an hour', async () => {
    const cookie = await visit();
    for (let i = 0; i < 4; i += 1) await visit(undefined, cookie);
    assert.equal((await stats()).views, 1);
    await Promise.all(Array.from({ length: 5 }, () => visit('rahim')));
    assert.equal((await stats()).views, 2);
    await visit(); // another browser
    assert.equal((await stats()).views, 3);
    // The half hour is over: MongoDB removed it.
    await StoreVisit.deleteMany({});
    await visit('rahim');
    assert.equal((await stats()).views, 4);
    const ttl = (await StoreVisit.collection.indexes()).find((i) => i.key.visitedAt);
    assert.equal(ttl?.expireAfterSeconds, 1800);
  });

  it('are per store, and leave out the seller’s own', async () => {
    await visit('rahim');
    await visit('rahim', '', 'fashion-point');
    await visit('gadget');
    assert.deepEqual([(await stats()).views, (await stats('fashion-point')).views], [1, 1]);
  });

  it('of one network with new cookies stop counting', async () => {
    for (let i = 0; i < 33; i += 1) await visit();
    assert.equal((await stats()).views, 30);
  });

  it('keep nothing that says who it was', async () => {
    await visit();
    await visit('rahim');
    const kept = JSON.stringify([await StoreVisit.find().lean(), await StoreDailyViews.find().lean()]);
    for (const secret of [String(ids.rahim), '127.0.0.1', 'rahim@example.com']) assert.ok(!kept.includes(secret), secret);
    assert.deepEqual(Object.keys((await ok('get', '/stores/gadget-house/stats')).stats).sort(), ['followers', 'products', 'rating', 'reviews', 'sales', 'views']);
  });

  it('are refused without the website’s header, and for stores that don’t exist', async () => {
    assert.equal((await request(app).post('/api/v1/stores/gadget-house/view')).status, 403);
    await refused(404, 'STORE_NOT_FOUND', 'post', '/stores/nobody/view');
  });

  it('are shown to the seller by day', async () => {
    const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
    await StoreDailyViews.create([
      { seller: ids.gadget, day: day(3), views: 10 },
      { seller: ids.gadget, day: day(40), views: 100 },
    ]);
    await visit('rahim');
    await ok('post', '/stores/gadget-house/follow', 'rahim');
    const { stats: s } = await ok('get', '/seller/shop/stats', 'gadget');
    assert.deepEqual([s.viewsToday, s.views30Days, s.views, s.followers, s.newFollowers30Days], [1, 11, 111, 1, 1]);
    assert.equal((await call('get', '/seller/shop/stats', 'rahim')).status, 403);
  });
});

// ---------- Reviews ----------

const review = (who: Who, productId: unknown, rating: number, comment = '') =>
  ok('put', '/reviews', who, { productId: String(productId), rating, comment });

describe('reviews', () => {
  it('need a delivered order of the product', async () => {
    const mine = await product('Mine', 'gadget');
    const body = { productId: String(mine._id), rating: 5 };
    assert.equal((await call('put', '/reviews').send(body)).status, 401);
    await refused(403, 'NOT_PURCHASED', 'put', '/reviews', 'rahim', body);
    await order('rahim', [{ product: mine }], { status: 'shipped', paymentStatus: 'pending' });
    await order('karim', [{ product: mine }]); // somebody else's
    await refused(403, 'NOT_PURCHASED', 'put', '/reviews', 'rahim', body);
    await order('rahim', [{ product: mine }]);
    assert.equal((await call('put', '/reviews', 'rahim').send(body)).status, 201);
    const own = await product('ShopSphere’s', null, { rating: 4.5, reviews: 120 });
    await order('rahim', [{ product: own }]);
    await refused(403, 'NOT_PURCHASED', 'put', '/reviews', 'rahim', { productId: String(own._id), rating: 1 });
    await order('gadget', [{ product: mine }]);
    await refused(403, 'OWN_STORE', 'put', '/reviews', 'gadget', body);
  });

  it('give the store and the product their rating', async () => {
    const [a, b] = [await product('A', 'gadget'), await product('B', 'gadget')];
    await order('rahim', [{ product: a }, { product: b }]);
    await order('karim', [{ product: a }]);
    await review('rahim', a._id, 5, 'Great');
    await review('karim', a._id, 4);
    await review('rahim', b._id, 2);
    const s = await stats();
    assert.deepEqual([s.rating, s.reviews], [3.7, 3]);
    const saved = await Product.findById(a._id).lean();
    assert.deepEqual([saved!.rating, saved!.reviews], [4.5, 2]);

    // Once per product: writing again changes it.
    const { message } = await review('karim', a._id, 1, 'It broke');
    assert.match(message, /updated/);
    assert.equal(await Review.countDocuments(), 3);
    assert.equal((await Product.findById(a._id).lean())!.rating, 3);

    await ok('delete', `/reviews/${a._id}`, 'karim');
    assert.equal((await Product.findById(a._id).lean())!.rating, 5);
    await refused(404, 'NOT_FOUND', 'delete', `/reviews/${a._id}`, 'karim');
    assert.equal((await stats()).reviews, 2);
  });

  it('never repeat with requests at the same moment', async () => {
    const a = await product('A', 'gadget');
    await order('rahim', [{ product: a }]);
    await Promise.all([5, 5, 5, 5].map((stars) => review('rahim', a._id, stars)));
    assert.equal(await Review.countDocuments(), 1);
  });

  it('are public with a shortened name, newest first, in pages and by stars', async () => {
    const products = [];
    for (let i = 0; i < 5; i += 1) products.push(await product(`P${i}`, 'gadget'));
    await order('rahim', products.map((p) => ({ product: p })));
    for (const [i, p] of products.entries()) await review('rahim', p._id, i === 0 ? 1 : 5, `No ${i}`);
    await Product.updateOne({ _id: products[4]._id }, { $set: { status: 'archived' } });

    const first = await ok('get', '/stores/gadget-house/reviews?limit=2');
    const list: StoreReview[] = first.reviews;
    assert.deepEqual(list.map((r) => r.comment), ['No 4', 'No 3']);
    assert.deepEqual([first.total, first.pages], [5, 3]);
    assert.deepEqual(first.summary, { rating: 4.2, reviews: 5, stars: { 1: 1, 2: 0, 3: 0, 4: 0, 5: 4 } });
    assert.equal(list[0].customer.name, 'Rahim K.');
    assert.deepEqual([list[0].product.id, list[0].product.title], [null, 'P4'], 'an archived product isn’t linked');
    assert.equal(list[1].product.id, String(products[3]._id));
    assert.ok(!JSON.stringify(first).includes(String(ids.rahim)));

    const one = await ok('get', '/stores/gadget-house/reviews?rating=1');
    assert.deepEqual([one.reviews.length, one.total, one.summary.reviews], [1, 1, 5]);
    await refused(400, 'INVALID_QUERY', 'get', '/stores/gadget-house/reviews?rating=6');
  });

  it('are checked: stars, length, odd characters and objects instead of ids', async () => {
    const a = await product('A', 'gadget');
    await order('rahim', [{ product: a }]);
    const productId = String(a._id);
    for (const body of [
      { productId, rating: 0 },
      { productId, rating: 4.5 },
      { productId, rating: 5, comment: 'x'.repeat(1001) },
      { productId: { $ne: null }, rating: 5 },
      { productId, rating: 5, seller: String(ids.fashion) },
    ]) {
      await refused(400, 'VALIDATION_ERROR', 'put', '/reviews', 'rahim', body);
    }
    const { review: saved } = await review('rahim', a._id, 5, '  <b>Nice</b>\u0000\r\n\n\n\nbuy ');
    assert.equal(saved.comment, '<b>Nice</b> \n\nbuy');
    const mine = await ok('get', `/reviews/mine?productIds=${productId},junk`, 'rahim');
    assert.deepEqual(mine.reviews.map((r: { productId: string; rating: number }) => [r.productId, r.rating]), [[productId, 5]]);
    assert.deepEqual((await ok('get', `/reviews/mine?productIds=${productId}`, 'karim')).reviews, []);
  });
});

// ---------- The seller's settings ----------

describe('store settings', () => {
  it('save what customers see', async () => {
    const { seller } = await ok('put', '/seller/shop', 'gadget', {
      ...shop,
      category: 'phones',
      location: 'Dhaka',
      contactEmail: 'Help@Gadget.com',
      contactPhone: '01712-345678',
    });
    assert.equal(seller.slug, 'gadget-house');
    const { store } = await ok('get', '/stores/gadget-house');
    assert.deepEqual(
      [store.description, store.category, store.location, store.contactEmail, store.contactPhone],
      ['All gadgets', { slug: 'phones', name: 'Phones' }, 'Dhaka', 'help@gadget.com', '01712345678'],
    );
    // Left out: unchanged. '': removed.
    await ok('put', '/seller/shop', 'gadget', { ...shop, location: '' });
    const { store: later } = await ok('get', '/stores/gadget-house');
    assert.deepEqual([later.location, later.contactEmail], ['', 'help@gadget.com']);
  });

  it('are checked', async () => {
    const wrong: [string, unknown][] = [
      ['slug', 'a'],
      ['slug', 'my shop'],
      ['slug', 'a/b'],
      ['slug', 'x--y'],
      ['slug', { $ne: '' }],
      ['category', 'nothing'],
      ['category', 'secret'],
      ['location', '<script>'],
      ['location', 'x'.repeat(121)],
      ['contactEmail', 'nope'],
      ['contactPhone', '123'],
      ['description', 'x'.repeat(501)],
    ];
    for (const [field, value] of wrong) {
      const { errors } = await refused(400, 'VALIDATION_ERROR', 'put', '/seller/shop', 'gadget', { ...shop, [field]: value });
      assert.deepEqual(Object.keys(errors), [field], `${field}: ${JSON.stringify(value)}`);
    }
  });

  it('change only the signed-in seller’s own store', async () => {
    assert.equal((await call('put', '/seller/shop').send(shop)).status, 401);
    for (const who of ['rahim', 'admin'] as const) assert.equal((await call('put', '/seller/shop', who).send(shop)).status, 403);
    await ok('put', '/seller/shop', 'fashion', { ...shop, shopName: 'Fashion Point', description: 'Clothes' });
    assert.equal((await ok('get', '/stores/gadget-house')).store.description, '');
  });

  it('move the store to a new address, and its old links follow', async () => {
    await ok('put', '/seller/shop', 'gadget', { ...shop, slug: 'Gadgets-BD' });
    assert.equal((await ok('get', '/stores/gadgets-bd')).store.slug, 'gadgets-bd');
    assert.equal((await ok('get', '/stores/gadget-house')).store.slug, 'gadgets-bd');
    // Nobody else may take the old one or the new one, at sign-up either.
    for (const slug of ['gadget-house', 'gadgets-bd']) {
      const { errors } = await refused(409, 'STORE_URL_TAKEN', 'put', '/seller/shop', 'fashion', { ...shop, shopName: 'Fashion Point', slug });
      assert.ok(errors.slug);
    }
    const signUp = (shopName: string) => ({ name: 'New Seller', email: 'new@example.com', password: PASSWORD, confirmPassword: PASSWORD, accountType: 'seller', phone: '01755555555', shopName });
    for (const name of ['Gadgets BD', 'gadget house']) await refused(409, 'SHOP_NAME_TAKEN', 'post', '/auth/register', undefined, signUp(name));
    // And back again.
    await ok('put', '/seller/shop', 'gadget', { ...shop, slug: 'gadget-house' });
    assert.equal((await ok('get', '/stores/gadgets-bd')).store.slug, 'gadget-house');
    const { seller } = (await User.findById(ids.gadget).lean()) as unknown as { seller: { previousSlugs: string[] } };
    assert.deepEqual(seller.previousSlugs, ['gadgets-bd']);
  });

  it('keep shop names unique, and renaming keeps the address', async () => {
    await refused(409, 'SHOP_NAME_TAKEN', 'put', '/seller/shop', 'fashion', { ...shop, shopName: 'GADGET  house' });
    const { seller } = await ok('put', '/seller/shop', 'gadget', { ...shop, shopName: 'Gadget World' });
    assert.deepEqual([seller.shopName, seller.slug], ['Gadget World', 'gadget-house']);
    await refused(409, 'SHOP_NAME_TAKEN', 'put', '/seller/shop', 'fashion', { ...shop, shopName: 'Gadget World' });
  });

  it('two sellers taking one address at the same moment: one gets it', async () => {
    const results = await Promise.all([
      call('put', '/seller/shop', 'gadget').send({ ...shop, slug: 'best-shop' }),
      call('put', '/seller/shop', 'fashion').send({ ...shop, shopName: 'Fashion Point', slug: 'best-shop' }),
    ]);
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  });
});

describe('logo and banner', () => {
  const files = () => (fs.existsSync(UPLOAD_DIR) ? fs.readdirSync(UPLOAD_DIR).filter((f) => f.endsWith('.png')) : []);

  it('are saved, replaced and removed with their files', async () => {
    const first = await uploadPhoto('logo', 'gadget');
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const { logo } = first.body.seller;
    assert.match(logo, /^\/api\/uploads\/products\/.+\.png$/);
    assert.equal((await request(app).get(logo)).status, 200);
    await uploadPhoto('banner', 'gadget', png(80));
    const second = await uploadPhoto('logo', 'gadget', png(60));
    assert.notEqual(second.body.seller.logo, logo);
    assert.equal((await request(app).get(logo)).status, 404, 'the old file is gone');
    assert.equal(files().length, 2);

    const { store } = await ok('get', '/stores/gadget-house');
    assert.ok(store.logo && store.banner);
    // Saving the details keeps them.
    await ok('put', '/seller/shop', 'gadget', shop);
    assert.equal((await ok('get', '/stores/gadget-house')).store.logo, store.logo);

    for (const photo of ['logo', 'banner']) assert.equal((await ok('delete', `/seller/shop/photos/${photo}`, 'gadget')).seller[photo], '');
    assert.equal(files().length, 0);
  });

  it('must be real pictures, small enough, from the seller', async () => {
    assert.equal((await uploadPhoto('logo', 'gadget', Buffer.from('<script>'))).status, 415);
    assert.equal((await uploadPhoto('logo', 'gadget', png(), 'a.svg', 'image/svg+xml')).status, 415);
    assert.equal((await uploadPhoto('logo', 'gadget', png(40, 60_000))).status, 413);
    assert.equal((await uploadPhoto('cover', 'gadget')).status, 400);
    assert.equal((await uploadPhoto('logo', 'rahim')).status, 403);
    await refused(400, 'INVALID_UPLOAD', 'put', '/seller/shop/photos/logo', 'gadget', { images: 'https://example.com/a.png' });
    assert.equal(files().length, 0);
  });
});
