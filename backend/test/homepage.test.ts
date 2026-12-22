// The homepage's product shelves (docs/HOMEPAGE_SHELVES.md): Flash Deals, New Arrivals, Trending, Best
// Sellers, Under 500 Tk and For You, each from real data; the event counting behind Trending and For You;
// validation, caching and privacy.
//
//   npm test
//
// In-memory MongoDB.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: '100000',
  LOGIN_GUESS_DAILY_LIMIT: '100000',
  RATE_LIMIT_MAX_REQUESTS: '100000',
  PRODUCT_EVENT_RATE_LIMIT: '100000',
  HOMEPAGE_CACHE_SECONDS: '0',
});
for (const name of ['CLIENT_URL', 'JWT_SECRET', 'TRENDING_DAYS', 'TRENDING_MIN_SCORE', 'BEST_SELLER_DAYS', 'BEST_SELLER_MIN_UNITS', 'RATE_LIMIT_STORE']) {
  delete process.env[name];
}

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Category } = await import('../src/models/Category.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Order } = await import('../src/models/Order.ts');
const { default: Wishlist } = await import('../src/models/Wishlist.ts');
const { default: ProductInteraction } = await import('../src/models/ProductInteraction.ts');
const { ProductEngagement, ProductEventSeen } = await import('../src/models/ProductEngagement.ts');
const shelves = await import('../src/services/homepageShelves.ts');

const PASSWORD = 'Secret123';
const DAY = 86_400_000;
let mongod: MongoMemoryServer;
type Id = mongoose.Types.ObjectId;
const ids: Record<string, Id> = {};

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([User, Category, Product, Order, Wishlist, ProductInteraction, ProductEngagement, ProductEventSeen].map((m) => (m as mongoose.Model<unknown>).init()));
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  shelves.clearHomepageCache();
  shelves.clearPersonalCache();
  process.env.HOMEPAGE_CACHE_SECONDS = '0';
  await Promise.all([User, Category, Product, Order, Wishlist, ProductInteraction, ProductEngagement, ProductEventSeen].map((m) => (m as mongoose.Model<unknown>).deleteMany({})));
  for (const [key, name] of [
    ['phones', 'Phones'],
    ['audio', 'Audio'],
    ['kitchen', 'Kitchen'],
  ]) {
    ids[key] = (await Category.create({ name, slug: key }))._id;
  }
  ids.alice = (await User.create({ name: 'Alice Rahman', email: 'alice@example.com', password: PASSWORD, role: 'customer', isEmailVerified: true }))._id;
  ids.bilal = (await User.create({ name: 'Bilal Hossain', email: 'bilal@example.com', password: PASSWORD, role: 'customer', isEmailVerified: true }))._id;
});

// ---------- Helpers ----------

let n = 0;
const product = async (fields: Record<string, unknown> = {}) => {
  n += 1;
  const doc = await Product.create({
    title: `Product ${n}`,
    brand: 'Acme',
    category: 'phones',
    price: 1000,
    stock: 10,
    image: `https://images.example.com/${n}.jpg`,
    ...fields,
  });
  return doc._id as Id;
};
/** Sets createdAt, which Mongoose otherwise fills in. */
const createdAgo = (id: Id, days: number) => Product.collection.updateOne({ _id: id }, { $set: { createdAt: new Date(Date.now() - days * DAY) } });

let seq = 0;
/** An order straight in the database, with one part for ShopSphere's own products. */
const order = async (user: Id, lines: { product: Id; quantity: number; cancelledQuantity?: number }[], partStatus: string, extra: Record<string, unknown> = {}) => {
  seq += 1;
  const orderStatus = partStatus === 'pending' || partStatus === 'confirmed' ? 'placed' : partStatus === 'returned' ? 'cancelled' : partStatus;
  await Order.collection.insertOne({
    orderNumber: `SS-HOME-${seq}`,
    user,
    items: lines.map((l) => ({ product: l.product, title: 'Item', price: 100, quantity: l.quantity, ...(l.cancelledQuantity && { cancelledQuantity: l.cancelledQuantity }), image: '' })),
    shippingAddress: { fullName: 'Alice Rahman', phone: '01712345678', street: '12 Lake Road', city: 'Dhaka', state: 'Dhaka', postalCode: '1205', country: 'Bangladesh' },
    paymentMethod: 'cod',
    paymentStatus: partStatus === 'delivered' ? 'paid' : 'pending',
    itemsTotal: 100,
    shippingFee: 60,
    total: 160,
    status: orderStatus,
    statusHistory: [{ status: 'placed', at: new Date() }],
    fulfillments: [{ _id: new mongoose.Types.ObjectId(), shopName: 'ShopSphere', status: partStatus, subtotal: 100, statusHistory: [] }],
    cancellations: [],
    createdAt: new Date(),
    updatedAt: new Date(),
    ...extra,
  });
};

const tokenOf = async (email: string) => {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data.accessToken as string;
};
const get = (path: string, token?: string) => {
  const req = request(app).get(`/api/v1${path}`);
  return token ? req.set('Authorization', `Bearer ${token}`) : req;
};
const titles = (res: request.Response) => (res.body.products as { title: string }[]).map((p) => p.title);
const idsOf = (res: request.Response) => (res.body.products as { id: string }[]).map((p) => p.id);
const event = (productId: Id | string, type: string, { token, consent = true, guest, cookie }: { token?: string; consent?: boolean; guest?: string; cookie?: string } = {}) => {
  const req = request(app).post('/api/v1/homepage/events');
  if (token) req.set('Authorization', `Bearer ${token}`);
  if (cookie) req.set('Cookie', cookie);
  if (consent) req.set('X-Analytics-Consent', 'granted');
  // Each guest is a different network.
  if (guest) req.set('X-Forwarded-For', guest);
  return req.send({ productId: String(productId), type });
};
const asGuests = async (fn: () => Promise<void>) => {
  app.set('trust proxy', 1);
  try {
    await fn();
  } finally {
    app.set('trust proxy', false);
  }
};

// ---------- All shelves ----------

describe('GET /api/v1/homepage/shelves', () => {
  it('returns all six shelves, empty on an empty store, never cached for others', async () => {
    await Product.deleteMany({});
    const res = await get('/homepage/shelves');
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.body.shelves).sort(), ['bestSellers', 'flashDeals', 'forYou', 'newArrivals', 'trending', 'under500']);
    for (const shelf of Object.values(res.body.shelves) as { products: unknown[]; total: number; failed?: boolean }[]) {
      assert.deepEqual(shelf.products, []);
      assert.equal(shelf.total, 0);
      assert.equal(shelf.failed, undefined);
    }
    assert.match(res.headers['cache-control'], /private, no-store/);
    assert.ok(!Number.isNaN(Date.parse(res.body.serverTime)));
  });

  it('sends only what a product card needs', async () => {
    await product({ title: 'Phone', description: 'A long description', costPrice: 700 });
    const [p] = (await get('/homepage/shelves')).body.shelves.newArrivals.products;
    assert.equal(p.title, 'Phone');
    assert.equal(p.description, undefined);
    assert.equal(p.costPrice, undefined);
    for (const field of ['id', 'price', 'image', 'stock', 'rating', 'reviews', 'discount', 'createdAt']) assert.ok(field in p, field);
  });

  it('limits every shelf, and refuses a bad limit', async () => {
    for (let i = 0; i < 5; i++) await product();
    assert.equal((await get('/homepage/shelves?limit=3')).body.shelves.newArrivals.products.length, 3);
    assert.equal((await get('/homepage/shelves?limit=abc')).status, 400);
    assert.equal((await get('/homepage/shelves?limit=500')).body.shelves.newArrivals.products.length, 5, 'capped at 20');
  });

  it('keeps the other shelves when one fails', async () => {
    await product({ title: 'Still here' });
    const original = Order.aggregate.bind(Order);
    (Order as unknown as { aggregate: unknown }).aggregate = () => {
      throw new Error('database hiccup');
    };
    const log = console.error;
    console.error = () => {};
    try {
      const res = await get('/homepage/shelves');
      assert.equal(res.status, 200);
      assert.equal(res.body.shelves.bestSellers.failed, true);
      assert.deepEqual(titles({ body: res.body.shelves.newArrivals } as request.Response), ['Still here']);
    } finally {
      (Order as unknown as { aggregate: unknown }).aggregate = original;
      console.error = log;
    }
  });
});

// ---------- Flash Deals ----------

describe('Flash Deals', () => {
  it('shows only running deals that are really discounted, in stock and orderable, biggest discount first', async () => {
    await product({ title: 'Third off', isFlashSale: true, price: 1000, oldPrice: 1500, flashSaleEndsAt: new Date(Date.now() + DAY) });
    await product({ title: 'Half off', isFlashSale: true, price: 500, oldPrice: 1000 });
    await product({ title: 'No discount', isFlashSale: true, price: 1000 });
    await product({ title: 'Ended', isFlashSale: true, price: 500, oldPrice: 1000, flashSaleEndsAt: new Date(Date.now() - 60_000) });
    await product({ title: 'Sold out', isFlashSale: true, price: 500, oldPrice: 1000, stock: 0 });
    await product({ title: 'Coming soon', isFlashSale: true, price: 500, oldPrice: 1000, availability: 'coming_soon' });
    await product({ title: 'Draft', isFlashSale: true, price: 500, oldPrice: 1000, status: 'draft' });
    await product({ title: 'Sale, not a flash deal', price: 500, oldPrice: 1000 });

    const res = await get('/homepage/flash-deals');
    assert.equal(res.status, 200);
    assert.deepEqual(titles(res), ['Half off', 'Third off']);
    assert.equal(res.body.products[0].discount, 50);
    assert.equal(res.body.products[1].discount, 33);
    assert.ok(Date.parse(res.body.products[1].flashSaleEndsAt) > Date.now());
    assert.equal(res.body.products[0].flashSaleEndsAt, null);
    assert.equal(res.body.total, 2);
  });

  it('drops a deal the moment it ends, even from the cache', async () => {
    process.env.HOMEPAGE_CACHE_SECONDS = '60';
    await product({ title: 'Ends soon', isFlashSale: true, price: 500, oldPrice: 1000, flashSaleEndsAt: new Date(Date.now() + 1200) });
    assert.deepEqual(titles(await get('/homepage/flash-deals')), ['Ends soon']);
    await new Promise((r) => setTimeout(r, 1400));
    const res = await get('/homepage/flash-deals');
    assert.deepEqual(titles(res), []);
    assert.equal(res.body.total, 0);
  });

  it('is the same list as the shop’s Flash filter (View All)', async () => {
    await product({ title: 'Running', isFlashSale: true, price: 500, oldPrice: 1000 });
    await product({ title: 'Over', isFlashSale: true, price: 500, oldPrice: 1000, flashSaleEndsAt: new Date(Date.now() - 1000) });
    const shop = await get('/products?deal=flash&facets=true');
    assert.deepEqual(titles(shop), ['Running']);
    assert.equal(shop.body.facets.deals.flash, 1);
    assert.deepEqual(titles(await get('/products?flashSale=true')), ['Running']);
  });

  it('lets admins set and clear the end time, and refuses a nonsense one', async () => {
    await User.create({ name: 'Store Admin', email: 'admin@example.com', password: PASSWORD, role: 'admin', isEmailVerified: true });
    const admin = await tokenOf('admin@example.com');
    const id = await product({ title: 'Deal', isFlashSale: true, price: 500, oldPrice: 1000 });
    const ends = new Date(Date.now() + 2 * DAY).toISOString();
    const put = (body: object) => request(app).put(`/api/v1/products/${id}`).set('Authorization', `Bearer ${admin}`).send(body);
    assert.equal((await put({ flashSaleEndsAt: ends })).status, 200);
    assert.equal((await Product.findById(id).lean())?.flashSaleEndsAt?.toISOString(), ends);
    assert.equal((await put({ flashSaleEndsAt: 'next tuesday' })).status, 400);
    assert.equal((await put({ flashSaleEndsAt: '2099-01-01T00:00:00Z' })).status, 400);
    assert.equal((await put({ flashSaleEndsAt: '' })).status, 200);
    assert.equal((await Product.findById(id).lean())?.flashSaleEndsAt, null);
  });
});

// ---------- New Arrivals and Under 500 ----------

describe('New Arrivals', () => {
  it('lists the shop’s products newest first, without unpublished, unlisted or hidden ones', async () => {
    await createdAgo(await product({ title: 'Last month' }), 30);
    await createdAgo(await product({ title: 'Yesterday' }), 1);
    await product({ title: 'Today' });
    await product({ title: 'Draft', status: 'draft' });
    await product({ title: 'Archived', status: 'archived' });
    await product({ title: 'Unlisted', visibility: 'unlisted' });
    await product({ title: 'Seller not approved', isActive: false });
    const res = await get('/homepage/new-arrivals');
    assert.deepEqual(titles(res), ['Today', 'Yesterday', 'Last month']);
  });

  it('pages', async () => {
    for (let i = 0; i < 5; i++) await createdAgo(await product({ title: `P${i}` }), 5 - i);
    const res = await get('/homepage/new-arrivals?page=2&limit=2');
    assert.deepEqual(titles(res), ['P2', 'P1']);
    assert.equal(res.body.total, 5);
    assert.equal(res.body.pages, 3);
    assert.match(res.headers['cache-control'], /public/);
  });
});

describe('Under 500 Tk', () => {
  it('includes ৳500 exactly, uses the price after discount, leaves out what can’t be bought, cheapest first', async () => {
    await product({ title: 'Exactly 500', price: 500 });
    await product({ title: '499 after discount', price: 499, oldPrice: 800 });
    await product({ title: '120', price: 120 });
    await product({ title: '501', price: 501 });
    await product({ title: 'Cheap but sold out', price: 100, stock: 0 });
    await product({ title: 'Cheap, discontinued', price: 100, availability: 'discontinued' });
    assert.deepEqual(titles(await get('/homepage/under-500')), ['120', '499 after discount', 'Exactly 500']);
  });
});

// ---------- Trending ----------

describe('Trending and event counting', () => {
  it('counts views and carts only with analytics consent, once per visitor per half hour', async () => {
    const id = await product({ title: 'Watched' });
    assert.equal((await event(id, 'view', { consent: false })).status, 202);
    assert.equal(await ProductEngagement.countDocuments(), 0, 'no consent: nothing counted');
    await asGuests(async () => {
      const first = await event(id, 'view', { guest: '203.0.113.1' }).expect(202);
      const cookie = String(first.headers['set-cookie']?.[0] ?? '').split(';')[0];
      assert.match(cookie, /^ss_guest=/);
      await event(id, 'view', { guest: '203.0.113.1', cookie }).expect(202);
      await event(id, 'cart', { guest: '203.0.113.1', cookie }).expect(202);
    });
    const [row] = await ProductEngagement.find().lean();
    assert.equal(row.views, 1, 'the repeat within half an hour is ignored');
    assert.equal(row.carts, 1);
    assert.match(row.day, /^\d{4}-\d{2}-\d{2}$/);
    const stored = JSON.stringify(await ProductEventSeen.find().lean());
    assert.ok(!stored.includes('203.0.113.1'), 'no IP address is kept');
  });

  it('counts at most 10 cookieless guests of one network per product per half hour', async () => {
    const id = await product();
    await asGuests(async () => {
      for (let i = 0; i < 14; i++) await event(id, 'view', { guest: '203.0.113.9' }).expect(202);
    });
    assert.equal((await ProductEngagement.findOne().lean())?.views, 10);
  });

  it('ignores products that aren’t in the shop, and refuses malformed events', async () => {
    const draft = await product({ status: 'draft' });
    await event(draft, 'view').expect(202);
    await event(new mongoose.Types.ObjectId(), 'view').expect(202);
    assert.equal(await ProductEngagement.countDocuments(), 0);
    assert.equal((await event('not-an-id', 'view')).status, 400);
    assert.equal((await event(draft, 'purchase')).status, 400);
    assert.equal((await request(app).post('/api/v1/homepage/events').send({ productId: String(draft), type: 'view', price: 1 })).status, 400);
  });

  it('ranks by views ×1, carts ×3, wishlist additions ×4 and units ordered ×5, with nothing made up', async () => {
    const viewed = await product({ title: 'Viewed by 4' });
    const carted = await product({ title: 'Carted by 2' });
    const wished = await product({ title: 'Wishlisted twice' });
    const bought = await product({ title: 'Ordered 2' });
    const once = await product({ title: 'One view only' });
    await product({ title: 'Nobody looked' });
    await asGuests(async () => {
      for (let i = 1; i <= 4; i++) await event(viewed, 'view', { guest: `203.0.113.${i}` }).expect(202);
      for (let i = 1; i <= 2; i++) await event(carted, 'cart', { guest: `198.51.100.${i}` }).expect(202);
      await event(once, 'view', { guest: '192.0.2.1' }).expect(202);
    });
    await Wishlist.create({ userId: ids.alice, items: [{ productId: wished, addedAt: new Date() }] });
    await Wishlist.create({ userId: ids.bilal, items: [{ productId: wished, addedAt: new Date() }] });
    await order(ids.alice, [{ product: bought, quantity: 2 }], 'pending');
    // Cancelled orders don't count.
    await order(ids.bilal, [{ product: once, quantity: 5 }], 'cancelled');

    const res = await get('/homepage/trending');
    assert.deepEqual(titles(res), ['Ordered 2', 'Wishlisted twice', 'Carted by 2', 'Viewed by 4']);
    assert.deepEqual(res.body.scores, [10, 8, 6, 4]);
    assert.ok(!titles(res).includes('One view only'), 'below TRENDING_MIN_SCORE (3)');
  });

  it('only looks at the last TRENDING_DAYS, and leaves out what can’t be bought', async () => {
    const old = await product({ title: 'Popular a month ago' });
    const gone = await product({ title: 'Popular, now sold out', stock: 0 });
    await Wishlist.create({ userId: ids.alice, items: [{ productId: old, addedAt: new Date(Date.now() - 30 * DAY) }, { productId: gone, addedAt: new Date() }] });
    await order(ids.alice, [{ product: old, quantity: 3 }], 'pending', { createdAt: new Date(Date.now() - 30 * DAY) });
    assert.deepEqual(titles(await get('/homepage/trending')), []);
  });
});

// ---------- Best Sellers ----------

describe('Best Sellers', () => {
  it('counts units of delivered parts only, without cancelled units, ranked by units', async () => {
    const a = await product({ title: 'Delivered 5' });
    const b = await product({ title: 'Delivered 3 of 4' });
    const c = await product({ title: 'Only placed', sold: 999 });
    const d = await product({ title: 'Returned' });
    const e = await product({ title: 'Cancelled' });
    await order(ids.alice, [{ product: a, quantity: 2 }], 'delivered');
    await order(ids.bilal, [{ product: a, quantity: 3 }], 'delivered');
    await order(ids.alice, [{ product: b, quantity: 4, cancelledQuantity: 1 }], 'delivered');
    await order(ids.alice, [{ product: c, quantity: 9 }], 'pending');
    await order(ids.alice, [{ product: d, quantity: 9 }], 'returned');
    await order(ids.alice, [{ product: e, quantity: 9 }], 'cancelled');
    // Delivered but the payment failed: not a sale.
    await order(ids.alice, [{ product: e, quantity: 9 }], 'delivered', { paymentStatus: 'failed' });
    const res = await get('/homepage/best-sellers');
    assert.deepEqual(titles(res), ['Delivered 5', 'Delivered 3 of 4']);
    assert.deepEqual(res.body.scores, [5, 3]);
  });

  it('counts each seller’s part by its own status', async () => {
    const seller = new mongoose.Types.ObjectId();
    const own = await product({ title: 'ShopSphere’s, delivered' });
    const theirs = await product({ title: 'Seller’s, still packing' });
    seq += 1;
    await Order.collection.insertOne({
      orderNumber: `SS-HOME-${seq}`,
      user: ids.alice,
      items: [
        { product: own, title: 'A', price: 100, quantity: 1, image: '' },
        { product: theirs, title: 'B', price: 100, quantity: 1, image: '', seller },
      ],
      shippingAddress: { fullName: 'A', phone: '01712345678', street: 'x', city: 'Dhaka', state: 'Dhaka', postalCode: '1205', country: 'BD' },
      paymentMethod: 'cod',
      paymentStatus: 'pending',
      itemsTotal: 200,
      shippingFee: 0,
      total: 200,
      status: 'shipped',
      fulfillments: [
        { _id: new mongoose.Types.ObjectId(), shopName: 'ShopSphere', status: 'delivered', subtotal: 100 },
        { _id: new mongoose.Types.ObjectId(), seller, shopName: 'Shop', status: 'packed', subtotal: 100 },
      ],
      createdAt: new Date(),
    });
    assert.deepEqual(titles(await get('/homepage/best-sellers')), ['ShopSphere’s, delivered']);
  });

  it('leaves out products no longer in the shop, and honours BEST_SELLER_DAYS', async () => {
    const hidden = await product({ title: 'Archived', status: 'archived' });
    const old = await product({ title: 'Sold last year' });
    await order(ids.alice, [{ product: hidden, quantity: 5 }], 'delivered');
    await order(ids.alice, [{ product: old, quantity: 5 }], 'delivered', { createdAt: new Date(Date.now() - 200 * DAY) });
    assert.deepEqual(titles(await get('/homepage/best-sellers')), []);
    process.env.BEST_SELLER_DAYS = '0';
    try {
      assert.deepEqual(titles(await get('/homepage/best-sellers')), ['Sold last year']);
    } finally {
      delete process.env.BEST_SELLER_DAYS;
    }
  });
});

// ---------- For You ----------

describe('For You', () => {
  it('gives guests popular products: trending first, then the newest', async () => {
    const hot = await product({ title: 'Hot' });
    await createdAgo(hot, 10);
    await product({ title: 'Newest' });
    await order(ids.alice, [{ product: hot, quantity: 1 }], 'pending');
    const res = await get('/homepage/for-you');
    assert.equal(res.body.basis, 'popular');
    assert.deepEqual(titles(res), ['Hot', 'Newest']);
    assert.equal(res.body.interests, undefined);
    assert.match(res.headers['cache-control'], /private, no-store/);
  });

  it('recommends from the account’s own categories and brands, without what it already bought or saved', async () => {
    const boughtPhone = await product({ title: 'Bought phone', category: 'phones', brand: 'Zen' });
    const savedPhone = await product({ title: 'Saved phone', category: 'phones' });
    await product({ title: 'Other phone', category: 'phones', rating: 4.5, reviews: 40 });
    await product({ title: 'Zen kettle', category: 'kitchen', brand: 'Zen' });
    await product({ title: 'Unrelated pan', category: 'kitchen' });
    await order(ids.alice, [{ product: boughtPhone, quantity: 1 }], 'delivered');
    await Wishlist.create({ userId: ids.alice, items: [{ productId: savedPhone, addedAt: new Date() }] });

    const token = await tokenOf('alice@example.com');
    const res = await get('/homepage/for-you', token);
    assert.equal(res.body.basis, 'personal');
    assert.deepEqual(res.body.interests, ['Phones']);
    const list = titles(res);
    assert.equal(list[0], 'Other phone');
    assert.equal(list[1], 'Zen kettle', 'same brand as a purchase');
    assert.ok(!list.includes('Bought phone') && !list.includes('Saved phone'));
    assert.equal(new Set(list).size, list.length, 'no product twice');
    assert.equal(list.at(-1), 'Unrelated pan', 'popular products fill the rest');
  });

  it('learns from the account’s own views and carts (with consent), and from nobody else’s', async () => {
    const headphones = await product({ title: 'Headphones', category: 'audio' });
    await product({ title: 'Speaker', category: 'audio' });
    await product({ title: 'Phone', category: 'phones' });
    const alice = await tokenOf('alice@example.com');
    const bilal = await tokenOf('bilal@example.com');
    await event(headphones, 'cart', { token: alice }).expect(202);
    assert.equal(await ProductInteraction.countDocuments({ user: ids.alice }), 1);

    const mine = await get('/homepage/for-you', alice);
    assert.equal(mine.body.basis, 'personal');
    assert.deepEqual(mine.body.interests, ['Audio']);
    assert.deepEqual(titles(mine).slice(0, 2).sort(), ['Headphones', 'Speaker'], 'its category first; carted, not bought, so still shown');
    const theirs = await get('/homepage/for-you', bilal);
    assert.equal(theirs.body.basis, 'popular', 'another account sees nothing of Alice’s');
  });

  it('keeps each account’s list apart even when cached, and never trusts a user id from the request', async () => {
    process.env.HOMEPAGE_CACHE_SECONDS = '60';
    await product({ title: 'Speaker', category: 'audio' });
    const kettle = await product({ title: 'Kettle', category: 'kitchen' });
    await Wishlist.create({ userId: ids.bilal, items: [{ productId: kettle, addedAt: new Date() }] });
    const alice = await tokenOf('alice@example.com');
    const bilal = await tokenOf('bilal@example.com');
    assert.equal((await get('/homepage/for-you', bilal)).body.basis, 'personal');
    assert.equal((await get('/homepage/for-you', alice)).body.basis, 'popular');
    assert.equal((await get(`/homepage/for-you?userId=${ids.bilal}`, alice)).body.basis, 'popular');
  });

  it('treats a forged token as a guest and asks for an expired one to be renewed', async () => {
    const forged = jwt.sign({ sub: String(ids.alice), sid: 'x', typ: 'access' }, 'not-the-secret');
    assert.equal((await get('/homepage/for-you', forged)).body.basis, 'popular');
    const expired = jwt.sign({ sub: String(ids.alice), sid: 'x', typ: 'access', iss: 'shopsphere-api' }, process.env.JWT_ACCESS_SECRET!, { expiresIn: -10 });
    const res = await get('/homepage/shelves', expired);
    assert.equal(res.status, 401);
    assert.equal(res.body.code, 'TOKEN_EXPIRED');
  });

  it('forgets the browsing history when analytics consent is withdrawn', async () => {
    const id = await product({ category: 'audio' });
    const alice = await tokenOf('alice@example.com');
    await event(id, 'view', { token: alice }).expect(202);
    assert.equal(await ProductInteraction.countDocuments({ user: ids.alice }), 1);
    const consent = await request(app)
      .post('/api/v1/consent')
      .set('Authorization', `Bearer ${alice}`)
      .send({ consentId: crypto.randomUUID(), version: '2026-12', functional: true, analytics: false, marketing: false });
    assert.ok([200, 201].includes(consent.status), JSON.stringify(consent.body));
    assert.equal(await ProductInteraction.countDocuments({ user: ids.alice }), 0);
  });
});

// ---------- Shelf pages ----------

describe('GET /api/v1/homepage/:shelf', () => {
  it('refuses an unknown shelf and bad paging', async () => {
    assert.equal((await get('/homepage/everything')).status, 400);
    assert.equal((await get('/homepage/trending?page=0')).status, 400);
    assert.equal((await get('/homepage/trending?limit=-1')).status, 400);
  });

  it('never lists a product twice across pages', async () => {
    for (let i = 0; i < 7; i++) await product({ price: 300 });
    const seen: string[] = [];
    for (let page = 1; page <= 3; page++) seen.push(...idsOf(await get(`/homepage/under-500?page=${page}&limit=3`)));
    assert.equal(seen.length, 7);
    assert.equal(new Set(seen).size, 7);
  });
});
