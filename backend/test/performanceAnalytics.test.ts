// Seller Performance Analytics (docs/SELLER_PERFORMANCE_ANALYTICS.md): best and top sellers, cancellations, returns
// and promotions, checked against orders made through the real endpoints (placed, delivered, paid, cancelled by each
// side, returned, refunded, with a promo code) and moved to known times; a seller only ever sees their own shop.
//
//   npm test
//
// In-memory MongoDB.
//
// Seller coupons don't exist on ShopSphere: every coupon (welcome, referral, promo code) and every campaign is made by
// ShopSphere, so the promotion scenarios use those.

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
  SELLER_ORDER_RATE_LIMIT: '100000',
  ORDER_CANCEL_RATE_LIMIT: '100000',
  ORDER_PLACE_RATE_LIMIT: '100000',
  SELLER_ANALYTICS_RATE_LIMIT: '100000',
  ANALYTICS_EXPORT_RATE_LIMIT: '100000',
  RATE_LIMIT_MAX_REQUESTS: '100000',
});
for (const name of ['EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'CLIENT_URL', 'JWT_SECRET', 'RETURN_WINDOW_DAYS']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Category } = await import('../src/models/Category.js');
const { default: Order } = await import('../src/models/Order.ts');
const { default: Coupon } = await import('../src/models/Coupon.ts');
const { default: Campaign } = await import('../src/models/Campaign.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { DAY_MS } = await import('../src/utils/days.ts');

type Who = 'rahim' | 'karim' | 'gadget' | 'books' | 'newshop' | 'admin';
type Name = 'phone' | 'watch' | 'novel';
const ids = {} as Record<Who, string>;
const tokens = {} as Record<Who, string>;
const addresses = {} as Record<Who, string>;
const products = {} as Record<Name, string>;
const categories = {} as Record<'electronics' | 'phones' | 'wearables' | 'books', string>;
const PASSWORD = 'Secret123';
const PEOPLE: Record<Who, { role: string; shop?: string }> = {
  rahim: { role: 'customer' },
  karim: { role: 'customer' },
  gadget: { role: 'seller', shop: 'Gadget House' },
  books: { role: 'seller', shop: 'Book Corner' },
  newshop: { role: 'seller', shop: 'New Shop' },
  admin: { role: 'admin' },
};
const MODELS = [User, Product, Category, Order, Coupon, Campaign, EmailJob] as unknown as mongoose.Model<unknown>[];

type Method = 'get' | 'post' | 'patch' | 'put';
const call = (method: Method, url: string, who?: Who, body?: object) => {
  const req = request(app)[method](`/api/v1${url}`);
  if (who) req.set('Authorization', `Bearer ${tokens[who]}`);
  return body ? req.send(body) : req;
};
const ok = async (method: Method, url: string, who: Who, body?: object) => {
  const res = await call(method, url, who, body);
  assert.ok(res.status < 300, `${method} ${url}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
const wait = () => new Promise((r) => setTimeout(r, 10));
const settled = async () => {
  for (let i = 0; i < 300 && (await Order.exists({ 'pendingEmails.0': { $exists: true } })); i++) await wait();
};

// ---------- A known week, in Bangladesh time ----------

const DHAKA = 6 * 3_600_000;
const dayStr = (t: number) => new Date(t + DHAKA).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => dayStr(Date.parse(`${day}T00:00:00Z`) - DHAKA + n * DAY_MS);
const SAT = (() => {
  let d = dayStr(Date.now() - 42 * DAY_MS);
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 6) d = addDays(d, -1);
  return d;
})();
const WEEK = `range=custom&from=${SAT}&to=${addDays(SAT, 6)}`;
const at = (day: number, h = 12) => new Date(Date.parse(`${addDays(SAT, day)}T00:00:00Z`) - DHAKA + h * 3_600_000);

let mongod: MongoMemoryServer;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all(MODELS.map((m) => m.init()));
});
after(async () => {
  await settled();
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await settled();
  await Promise.all(MODELS.map((m) => m.deleteMany({})));
  for (const [who, { role, shop }] of Object.entries(PEOPLE) as [Who, (typeof PEOPLE)[Who]][]) {
    const user = await User.create({
      name: `${who[0].toUpperCase()}${who.slice(1)} Test`,
      email: `${who}@example.com`,
      password: PASSWORD,
      role,
      phone: '+8801712345678',
      isEmailVerified: true,
      addresses: [{ fullName: 'Test Person', phone: '+8801712345678', street: 'House 12, Road 5', city: 'Dhaka', state: 'Dhaka', postalCode: '1212', country: 'Bangladesh', isDefault: true }],
      ...(shop && { seller: { shopName: shop, slug: shop.toLowerCase().replace(' ', '-'), status: 'approved', businessType: 'individual', appliedAt: new Date() } }),
    });
    ids[who] = String(user._id);
    addresses[who] = String((user.addresses as unknown as { _id: unknown }[])[0]._id);
    const res = await request(app).post('/api/v1/auth/login').send({ email: `${who}@example.com`, password: PASSWORD });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[who] = res.body.data.accessToken;
  }
  const electronics = await Category.create({ name: 'Electronics', slug: 'electronics' });
  const phones = await Category.create({ name: 'Phones', slug: 'phones', parentId: electronics._id });
  const wearables = await Category.create({ name: 'Wearables', slug: 'wearables', parentId: electronics._id });
  const books = await Category.create({ name: 'Books', slug: 'books' });
  Object.assign(categories, { electronics: String(electronics._id), phones: String(phones._id), wearables: String(wearables._id), books: String(books._id) });
  const make = async (name: Name, title: string, price: number, category: string, seller: Who) => {
    const p = await Product.create({ title, brand: 'Generic', category, price, stock: 500, image: `https://example.com/${name}.jpg`, seller: ids[seller] });
    products[name] = String(p._id);
  };
  await make('phone', 'Galaxy Phone', 1000, 'phones', 'gadget');
  await make('watch', 'Smart Watch', 300, 'wearables', 'gadget');
  await make('novel', 'Bengali Novel', 500, 'books', 'books');
});

// ---------- Orders through the real endpoints ----------

type Cart = Partial<Record<Name, number>>;
const lines = (cart: Cart) => Object.entries(cart).map(([name, quantity]) => ({ productId: products[name as Name], quantity }));
const order = async (who: Who, cart: Cart, extra: object = {}) => {
  const { order: o } = await ok('post', '/orders', who, { items: lines(cart), addressId: addresses[who], paymentMethod: 'cod', ...extra });
  await settled();
  return o.id as string;
};
const STEPS = ['confirmed', 'processing', 'packed', 'shipped', 'out_for_delivery', 'delivered'];
const sellersOf = (cart: Cart) => [...new Set(Object.keys(cart).map((n) => (n === 'novel' ? 'books' : 'gadget')))] as Who[];
/** Placed, delivered by each shop, and the cash recorded by an admin. */
const paid = async (who: Who, cart: Cart, extra: object = {}) => {
  const id = await order(who, cart, extra);
  for (const s of sellersOf(cart)) for (const status of STEPS) await ok('patch', `/seller/orders/${id}/status`, s, { status });
  await ok('patch', `/orders/${id}/payment`, 'admin', { status: 'paid' });
  await settled();
  return id;
};
/** Moves an order to a time: placed then (and paid then, when it was). */
const when = async (id: string, date: Date) => {
  const o = await Order.findById(id).lean();
  await Order.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { createdAt: date, ...(o?.paidAt && { paidAt: date }) } });
};
const partOf = async (id: string, seller: Who) => {
  const o = (await Order.findById(id).lean())!;
  return o.fulfillments.find((f) => String(f.seller) === ids[seller])!;
};
/** A return asked for, then answered by the shop: 'approve', 'complete' (after approving), 'reject' or left waiting. */
const returned = async (id: string, cart: Cart, to: 'requested' | 'rejected' | 'completed', who: Who = 'rahim') => {
  const part = await partOf(id, 'gadget');
  const res = await call('post', `/orders/${id}/returns`, who, { fulfillmentId: String(part._id), items: lines(cart), reason: to === 'rejected' ? 'changed_mind' : 'damaged' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const r = res.body.order.returns.at(-1);
  const answer = (body: object) => ok('patch', `/seller/orders/${id}/returns/${r.id}`, 'gadget', body);
  if (to === 'rejected') await answer({ decision: 'reject', note: 'It was used' });
  if (to === 'completed') {
    await answer({ decision: 'approve' });
    await answer({ decision: 'complete' });
  }
  await settled();
};
const get = async (path: string, who: Who = 'gadget') => (await ok('get', `/seller/analytics/${path}`, who)).analytics;
const titles = (list: { title: string }[]) => list.map((p) => p.title);

// ---------- Best and top sellers ----------

describe('best and top sellers', () => {
  it('rank the shop’s own products by units, revenue and orders, once per order and without other shops', async () => {
    await paid('rahim', { phone: 1, watch: 4 }); // several products in one order
    await paid('karim', { watch: 2 });
    await paid('rahim', { phone: 1 });
    await paid('karim', { phone: 1, novel: 1 }); // two shops in one order
    await paid('rahim', { novel: 3 });
    await order('karim', { phone: 5 }); // never paid: no sale

    const best = await get('best-sellers?range=30d');
    assert.equal(best.sort, 'units');
    assert.deepEqual(titles(best.products), ['Smart Watch', 'Galaxy Phone'], 'most units first');
    const watch = best.products[0];
    assert.deepEqual([watch.unitsSold, watch.orders, watch.revenue, watch.averagePrice, watch.category, watch.stock, watch.image], [6, 2, 1800, 300, 'Electronics › Wearables', 494, 'https://example.com/watch.jpg']);
    assert.deepEqual(best.totals, { unitsSold: 9, returnedUnits: 0, revenue: 4800, orders: 4 });
    assert.equal(watch.unitsGrowth, null, 'nothing before: no growth figure');

    assert.deepEqual(titles((await get('best-sellers?range=30d&sort=revenue')).products), ['Galaxy Phone', 'Smart Watch'], 'more money from fewer units');
    assert.deepEqual(titles((await get('best-sellers?range=30d&sort=orders')).products), ['Galaxy Phone', 'Smart Watch']);

    const top = await get('top-sellers?range=30d');
    assert.equal(top.sort, 'revenue');
    assert.deepEqual(
      top.products.map((p: { title: string; revenue: number; share: number; unitsSold: number; orders: number }) => [p.title, p.revenue, p.share, p.unitsSold, p.orders]),
      [
        ['Galaxy Phone', 3000, 62.5, 3, 3],
        ['Smart Watch', 1800, 37.5, 6, 2],
      ],
    );
    assert.deepEqual(titles((await get('top-sellers?range=30d&sort=units')).products), ['Smart Watch', 'Galaxy Phone']);

    const books = await get('best-sellers?range=30d', 'books');
    assert.deepEqual(books.products.map((p: { title: string; unitsSold: number; orders: number }) => [p.title, p.unitsSold, p.orders]), [['Bengali Novel', 4, 2]]);

    const wearables = await get(`best-sellers?range=30d&category=${categories.electronics}`);
    assert.equal(wearables.total, 2, 'a category keeps its sub-categories');
    assert.deepEqual(titles((await get(`best-sellers?range=30d&category=${categories.wearables}`)).products), ['Smart Watch']);
    assert.deepEqual(
      wearables.categories.map((c: { name: string }) => c.name),
      ['Electronics', 'Electronics › Phones', 'Electronics › Wearables'],
    );

    const paged = await get('best-sellers?range=30d&limit=1&page=2');
    assert.deepEqual([titles(paged.products), paged.page, paged.pages, paged.total], [['Galaxy Phone'], 2, 2, 2]);
  });

  it('follow chosen products over time, only the shop’s own', async () => {
    await paid('rahim', { phone: 2, watch: 1 });
    const t = await get(`product-trends?range=7d&products=${products.watch},${products.novel},${products.phone}`);
    assert.deepEqual(t.products.map((p: { title: string; unitsSold: number; revenue: number }) => [p.title, p.unitsSold, p.revenue]), [
      ['Smart Watch', 1, 300],
      ['Galaxy Phone', 2, 2000],
    ]);
    assert.equal(t.products[0].points.length, 7);
    assert.equal((await call('get', '/seller/analytics/product-trends?range=7d', 'gadget')).status, 400);
    assert.equal((await call('get', '/seller/analytics/product-trends?range=7d&products=nope', 'gadget')).status, 400);
  });
});

// ---------- Cancellations ----------

describe('cancellation rate', () => {
  it('counts orders placed in the period, and who cancelled what, why and when', async () => {
    const a = await order('rahim', { phone: 1, watch: 1 });
    await ok('post', `/orders/${a}/cancel`, 'rahim', { reason: 'changed_mind' }); // the customer, before anything happened
    const b = await order('karim', { watch: 2 });
    await ok('patch', `/seller/orders/${b}/status`, 'gadget', { status: 'confirmed' });
    await ok('post', `/seller/orders/${b}/cancel`, 'gadget', { reason: 'out_of_stock' }); // the shop
    const c = await paid('rahim', { phone: 1, watch: 1 });
    // ShopSphere, after the cash was taken: the watch is refunded.
    const { order: cancelled } = await ok('post', `/admin/orders/${c}/cancel`, 'admin', {
      reason: 'customer_request',
      override: true,
      description: 'Refused at the door',
      items: lines({ watch: 1 }),
    });
    const refund = cancelled.cancellations.at(-1);
    assert.equal(refund.refund.status, 'pending');
    await ok('patch', `/admin/orders/${c}/cancellations/${refund.id}/refund`, 'admin', { status: 'refunded', reference: 'BKASH-1' });
    await paid('karim', { phone: 1 });
    const d = await order('rahim', { novel: 1 }); // another shop
    await ok('post', `/orders/${d}/cancel`, 'rahim', { reason: 'changed_mind' });
    await settled();

    const s = await get('cancellations?range=30d');
    assert.deepEqual(s.current, { orders: 4, cancelledOrders: 2, partlyCancelledOrders: 1, rate: 50 });
    assert.deepEqual([s.cancellations, s.cancelledUnits], [3, 5]);
    assert.deepEqual(s.impact, { total: 2200, beforePayment: 1900, refunded: 300 });
    const pick = (list: { key: string; count: number; units: number; value: number }[]) => list.map((x) => [x.key, x.count, x.units, x.value]);
    assert.deepEqual(pick(s.byInitiator).sort(), [
      ['admin', 1, 1, 300],
      ['customer', 1, 2, 1300],
      ['seller', 1, 2, 600],
    ]);
    assert.deepEqual(s.byInitiator.map((x: { key: string; label: string }) => [x.key, x.label]).sort(), [
      ['admin', 'ShopSphere'],
      ['customer', 'Customer'],
      ['seller', 'Your shop'],
    ]);
    assert.deepEqual(s.byReason.map((x: { key: string }) => x.key).sort(), ['changed_mind', 'customer_request', 'out_of_stock'], 'only reasons that were given');
    assert.deepEqual(s.byStatus.map((x: { key: string }) => x.key).sort(), ['confirmed', 'delivered', 'pending']);
    assert.deepEqual(
      s.products.map((p: { title: string; orderedUnits: number; cancelledUnits: number; rate: number }) => [p.title, p.orderedUnits, p.cancelledUnits, p.rate]),
      [
        ['Smart Watch', 4, 4, 100],
        ['Galaxy Phone', 3, 1, 33.3],
      ],
    );
    assert.deepEqual(s.byCategory.map((x: { label: string; units: number }) => [x.label, x.units]), [
      ['Electronics › Wearables', 4],
      ['Electronics › Phones', 1],
    ]);
    assert.equal(s.insights.mostCancelledProduct, 'Smart Watch');
    assert.equal(s.insights.sellerShare, 33.3);
    assert.equal(s.trend.reduce((n: number, t: { orders: number }) => n + t.orders, 0), 4);

    const seller = await get('cancellations?range=30d&by=seller');
    assert.deepEqual([seller.cancellations, seller.filters.by, seller.current.rate], [1, 'seller', 50], 'by narrows the cancellations, not the rate');
    const phone = await get(`cancellations?range=30d&product=${products.phone}`);
    assert.deepEqual([phone.current.orders, phone.current.cancelledOrders, phone.cancelledUnits], [3, 1, 1]);

    const books = await get('cancellations?range=30d', 'books');
    assert.deepEqual([books.current.rate, books.byInitiator[0].key], [100, 'customer']);
  });
});

// ---------- Returns ----------

describe('return rate', () => {
  it('counts completed returns only, partial and whole, and keeps refunds without a return apart', async () => {
    const a = await paid('rahim', { phone: 2, watch: 1 });
    await returned(a, { phone: 1 }, 'completed'); // part of the package
    const b = await paid('karim', { watch: 2 });
    await returned(b, { watch: 2 }, 'completed', 'karim'); // the whole package
    const c = await paid('rahim', { phone: 1 });
    await returned(c, { phone: 1 }, 'rejected');
    const d = await paid('karim', { phone: 1 });
    await returned(d, { phone: 1 }, 'requested', 'karim'); // still waiting
    const e = await paid('rahim', { phone: 1, watch: 1 });
    await ok('post', `/admin/orders/${e}/cancel`, 'admin', { reason: 'customer_request', override: true, description: 'Money back', items: lines({ watch: 1 }) });
    await settled();
    assert.equal((await partOf(b, 'gadget')).status, 'returned');

    const r = await get('returns?range=30d');
    assert.deepEqual(r.current, { soldUnits: 8, returnedUnits: 3, rate: 37.5, orders: 5, ordersWithReturns: 2, orderRate: 40 });
    assert.deepEqual(r.requests, { total: 4, requested: 1, approved: 0, rejected: 1, completed: 2 });
    assert.deepEqual(r.refunds, { returns: 1600, withoutReturn: 300 });
    assert.deepEqual(
      r.products.map((p: { title: string; soldUnits: number; returnedUnits: number; rate: number }) => [p.title, p.soldUnits, p.returnedUnits, p.rate]),
      [
        ['Smart Watch', 3, 2, 66.7],
        ['Galaxy Phone', 5, 1, 20],
      ],
    );
    assert.deepEqual(r.byReason.map((x: { key: string; count: number }) => [x.key, x.count]).sort(), [
      ['changed_mind', 1],
      ['damaged', 3],
    ]);
    assert.deepEqual(r.insights, { mostReturned: 'Smart Watch', highestRate: 'Smart Watch', lowestRate: 'Galaxy Phone', worstCategory: 'Electronics › Wearables' });

    const rejected = await get('returns?range=30d&status=rejected');
    assert.deepEqual([rejected.requests.total, rejected.requests.rejected, rejected.current.rate], [1, 1, 37.5], 'status narrows the requests');

    const top = await get('top-sellers?range=30d&sort=return_rate');
    assert.deepEqual(top.products.map((p: { title: string; returnRate: number; returnedUnits: number }) => [p.title, p.returnRate, p.returnedUnits]), [
      ['Galaxy Phone', 20, 1],
      ['Smart Watch', 66.7, 2],
    ]);
    assert.deepEqual((await get('best-sellers?range=30d')).totals, { unitsSold: 5, returnedUnits: 3, revenue: 4300, orders: 5 }, 'returned units are not sold');

    assert.deepEqual((await get('returns?range=30d', 'books')).current.soldUnits, 0);
  });
});

// ---------- Promotions ----------

const promoCode = (over: object = {}) =>
  ok('post', '/admin/promo-codes', 'admin', {
    code: 'SAVE10',
    description: 'Ten off',
    type: 'percentage',
    value: 10,
    maxDiscount: null,
    minPurchase: 0,
    usageLimit: null,
    perCustomerLimit: null,
    newCustomersOnly: false,
    startDate: null,
    endDate: null,
    enabled: true,
    categories: [],
    products: [],
    sellers: [],
    ...over,
  });

describe('promotion performance', () => {
  it('splits orders with a ShopSphere coupon or campaign price from the rest, without claiming extra sales', async () => {
    await promoCode();
    const a = await paid('rahim', { phone: 1, watch: 1 }, { couponCode: 'SAVE10' });
    const b = await paid('karim', { phone: 1, novel: 1 }, { couponCode: 'SAVE10' }); // a coupon shared by two shops
    const c = await paid('rahim', { watch: 2 });
    await paid('karim', { phone: 1 });
    // A flash sale price on the watches.
    const sale = await Campaign.create({ name: 'Winter Sale', slug: 'winter-sale', campaignType: 'flash_sale', startAt: new Date(Date.now() - DAY_MS), endAt: new Date(Date.now() + DAY_MS), status: 'active', createdBy: ids.admin });
    await Order.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(c) },
      { $set: { 'items.0.price': 250, 'items.0.campaign': { campaignId: sale._id, campaignProduct: new mongoose.Types.ObjectId(), name: 'Winter Sale', regularPrice: 300 } } },
    );
    const aCut = (await partOf(a, 'gadget')).discount;
    const bCut = (await partOf(b, 'gadget')).discount;
    assert.equal(aCut, 130);
    assert.ok(bCut > 0 && bCut < 150, 'the shop’s share of the coupon');

    const p = await get('promotions?range=30d');
    assert.deepEqual(
      [p.summary.orders, p.summary.promoOrders, p.summary.promoRate, p.summary.couponDiscount, p.summary.campaignDiscount, p.summary.discount],
      [4, 3, 75, aCut + bCut, 100, aCut + bCut + 100],
    );
    assert.equal(p.summary.promoRevenue, 1300 - aCut + 1000 - bCut + 500);
    assert.equal(p.summary.otherRevenue, 1000);
    assert.equal(p.summary.averageDiscount, Math.round(((aCut + bCut + 100) / 3) * 100) / 100);
    assert.deepEqual([p.other.orders, p.other.averageOrderValue, p.promo.orders], [1, 1000, 3]);
    assert.deepEqual(
      p.promotions.map((r: { kind: string; name: string; type: string; category: string | null; status: string; orders: number; units: number; sales: number; discount: number }) => [
        r.kind,
        r.name,
        r.type,
        r.category,
        r.status,
        r.orders,
        r.units,
        r.sales,
        r.discount,
      ]),
      [
        ['coupon', 'SAVE10', 'percentage', 'promo', 'active', 2, 3, 2300 - aCut - bCut, aCut + bCut],
        ['campaign', 'Winter Sale', 'flash_sale', null, 'active', 1, 2, 500, 100],
      ],
    );
    assert.equal(p.insights.mostUsed, 'SAVE10');
    assert.equal(p.insights.bestProduct, 'Galaxy Phone');
    assert.ok(!JSON.stringify(p).includes('incremental'));

    const coupons = await get('promotions?range=30d&type=coupon');
    assert.deepEqual([coupons.summary.promoOrders, coupons.summary.campaignDiscount, coupons.promotions.length], [2, 0, 1]);
    const campaigns = await get('promotions?range=30d&type=campaign');
    assert.deepEqual([campaigns.summary.promoOrders, campaigns.summary.couponDiscount, campaigns.promotions[0].name], [1, 0, 'Winter Sale']);

    const books = await get('promotions?range=30d', 'books');
    assert.deepEqual([books.summary.orders, books.summary.promoOrders, books.promotions.length], [1, 1, 1]);
  });

  it('shows no promotion when none was used', async () => {
    await paid('rahim', { phone: 1 });
    await paid('karim', { watch: 1 });
    const p = await get('promotions?range=30d');
    assert.deepEqual([p.summary.orders, p.summary.promoOrders, p.summary.promoRate, p.summary.discount, p.summary.averageDiscount, p.promotions], [2, 0, 0, 0, null, []]);
    assert.deepEqual(p.insights, { mostUsed: null, topRevenue: null, topDiscount: null, topAverageOrder: null, bestProduct: null });
    assert.equal(p.other.revenue, 1300);
  });
});

// ---------- Dates, privacy, empty shops and CSV ----------

describe('date filters', () => {
  it('compare the period with the one before it, by the day each order was paid or placed', async () => {
    const now1 = await paid('rahim', { phone: 2, watch: 1 });
    const before1 = await paid('karim', { phone: 1 });
    const outside = await paid('rahim', { phone: 9 });
    const cancelled = await order('karim', { watch: 1 });
    await ok('post', `/orders/${cancelled}/cancel`, 'karim', { reason: 'changed_mind' });
    await when(now1, at(2));
    await when(cancelled, at(3));
    await when(before1, at(-3));
    await when(outside, at(-30));

    const best = await get(`best-sellers?${WEEK}&sort=growth`);
    assert.deepEqual(
      best.products.map((p: { title: string; unitsSold: number; previousUnits: number; unitsGrowth: number | null }) => [p.title, p.unitsSold, p.previousUnits, p.unitsGrowth]),
      [
        ['Smart Watch', 1, 0, null], // new: first when sorting by growth
        ['Galaxy Phone', 2, 1, 100],
      ],
    );
    assert.equal(best.period.firstDay, SAT);
    const cancels = await get(`cancellations?${WEEK}`);
    assert.deepEqual([cancels.current, cancels.previous.orders, cancels.rateChange], [{ orders: 2, cancelledOrders: 1, partlyCancelledOrders: 0, rate: 50 }, 1, 50]);
    assert.equal((await get(`returns?${WEEK}`)).previous.soldUnits, 1);
    assert.equal((await get(`promotions?${WEEK}`)).summary.orders, 1);
    assert.equal((await get('best-sellers?range=today')).total, 0, 'everything was moved into the past');
    assert.equal((await call('get', '/seller/analytics/best-sellers?range=custom&from=2026-01-01', 'gadget')).status, 400);
  });
});

const PATHS = ['best-sellers', 'top-sellers', 'cancellations', 'returns', 'promotions'];

describe('privacy', () => {
  it('lets a seller see only their own shop, whatever the request says', async () => {
    await paid('rahim', { novel: 2 });
    for (const path of PATHS) {
      assert.equal((await call('get', `/seller/analytics/${path}?range=30d&sellerId=${ids.books}`, 'gadget')).status, 400, path);
      assert.equal((await call('get', `/seller/analytics/${path}?range=30d`)).status, 401, path);
      assert.equal((await call('get', `/seller/analytics/${path}?range=30d`, 'rahim')).status, 403, path);
    }
    // Another shop's product or category as a filter finds nothing.
    const other = await get(`cancellations?range=30d&product=${products.novel}`);
    assert.deepEqual([other.current.orders, other.products], [0, []]);
    assert.equal((await get(`returns?range=30d&product=${products.novel}`)).current.soldUnits, 0);
    assert.equal((await get(`best-sellers?range=30d&category=${categories.books}`)).total, 0);
    assert.deepEqual((await get(`product-trends?range=30d&products=${products.novel}`)).products, []);
    assert.equal((await call('get', '/seller/analytics/returns?range=30d&status=lost', 'gadget')).status, 400);
    assert.equal((await call('get', '/seller/analytics/cancellations?range=30d&by=robot', 'gadget')).status, 400);
    assert.equal((await call('get', '/seller/analytics/promotions?range=30d&type=seller', 'gadget')).status, 400);
  });
});

describe('a shop without sales', () => {
  it('gets zeros and empty lists, never made-up figures', async () => {
    const best = await get('best-sellers?range=30d', 'newshop');
    assert.deepEqual([best.products, best.total, best.totals], [[], 0, { unitsSold: 0, returnedUnits: 0, revenue: 0, orders: 0 }]);
    const top = await get('top-sellers?range=30d', 'newshop');
    assert.deepEqual(top.products, []);
    const cancels = await get('cancellations?range=30d', 'newshop');
    assert.deepEqual([cancels.current.rate, cancels.byReason, cancels.products, cancels.insights.commonestReason, cancels.rateChange], [null, [], [], null, null]);
    const returns = await get('returns?range=30d', 'newshop');
    assert.deepEqual([returns.current.rate, returns.requests.total, returns.products, returns.insights.mostReturned], [null, 0, [], null]);
    const promos = await get('promotions?range=30d', 'newshop');
    assert.deepEqual([promos.summary.orders, promos.summary.promoRate, promos.promotions], [0, null, []]);
  });
});

describe('CSV export', () => {
  it('downloads each section with its filters', async () => {
    await promoCode();
    const a = await paid('rahim', { phone: 2, watch: 1 }, { couponCode: 'SAVE10' });
    await returned(a, { watch: 1 }, 'completed');
    for (const section of PATHS) {
      const res = await call('get', `/seller/analytics/export?section=${section}&range=30d`, 'gadget');
      assert.equal(res.status, 200, section);
      assert.match(res.headers['content-type'], /text\/csv/);
      assert.match(res.headers['content-disposition'], new RegExp(`shopsphere-${section}-`));
      assert.ok(res.text.length > 20, section);
      if (section !== 'cancellations') assert.ok(res.text.includes(section === 'promotions' ? 'SAVE10' : 'Galaxy Phone'), `${section}: ${res.text}`);
    }
    const books = await call('get', '/seller/analytics/export?section=best-sellers&range=30d', 'books');
    assert.ok(!books.text.includes('Galaxy Phone'), 'only the shop’s own products');
  });
});
