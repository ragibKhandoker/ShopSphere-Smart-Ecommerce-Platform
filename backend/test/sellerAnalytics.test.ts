// Seller Store Analytics (docs/SELLER_ANALYTICS.md): every figure checked against orders made through the real
// endpoints (placed, moved along, cancelled, refunded), the recorded commission, date ranges and comparisons,
// and that a seller only ever sees their own shop.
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
  SELLER_ORDER_RATE_LIMIT: '100000',
  ORDER_CANCEL_RATE_LIMIT: '100000',
  ORDER_PLACE_RATE_LIMIT: '100000',
  RATE_LIMIT_MAX_REQUESTS: '100000',
});
for (const name of ['EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'CLIENT_URL', 'JWT_SECRET']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Order } = await import('../src/models/Order.ts');
const { default: CommissionSettings } = await import('../src/models/CommissionSettings.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { analyticsWindow } = await import('../src/services/sellerAnalytics.ts');
const { dayOf, DAY_MS } = await import('../src/utils/days.ts');

type Who = 'rahim' | 'karim' | 'gadget' | 'books' | 'admin';
type Name = 'phone' | 'watch' | 'novel' | 'mug';
const ids = {} as Record<Who, string>;
const tokens = {} as Record<Who, string>;
const addresses = {} as Record<Who, string>;
const products = {} as Record<Name, string>;
const PASSWORD = 'Secret123';
const PEOPLE: Record<Who, { role: string; shop?: string }> = {
  rahim: { role: 'customer' },
  karim: { role: 'customer' },
  gadget: { role: 'seller', shop: 'Gadget House' },
  books: { role: 'seller', shop: 'Book Corner' },
  admin: { role: 'admin' },
};
const MODELS = [User, Product, Order, CommissionSettings, EmailJob] as unknown as mongoose.Model<unknown>[];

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
  const make = async (name: Name, title: string, price: number, seller?: Who) => {
    const p = await Product.create({ title, brand: 'Generic', category: 'phones', price, stock: 50, image: `https://example.com/${name}.jpg`, ...(seller && { seller: ids[seller] }) });
    products[name] = String(p._id);
  };
  await make('phone', 'Galaxy Phone', 1000, 'gadget');
  await make('watch', 'Smart Watch', 300, 'gadget');
  await make('novel', 'Bengali Novel', 500, 'books');
  await make('mug', 'ShopSphere Mug', 200);
  // 10% for everyone, 5% agreed with Book Corner.
  await ok('put', '/admin/commission', 'admin', { platformRate: 10 });
  await ok('patch', `/admin/sellers/${ids.books}/commission`, 'admin', { rate: 5 });
});

// ---------- Orders through the real endpoints ----------

interface Placed {
  id: string;
}
const place = async (cart: Partial<Record<Name, number>>, who: Who = 'rahim'): Promise<Placed> => {
  const items = Object.entries(cart).map(([name, quantity]) => ({ productId: products[name as Name], quantity }));
  const { order } = await ok('post', '/orders', who, { items, addressId: addresses[who], paymentMethod: 'cod' });
  await settled();
  return order;
};
const STEPS = ['confirmed', 'processing', 'packed', 'shipped', 'out_for_delivery', 'delivered'];
const deliver = async (id: string, seller: Who) => {
  for (const status of STEPS) await ok('patch', `/seller/orders/${id}/status`, seller, { status });
  await settled();
};
/** Delivered by its sellers, and the cash recorded by an admin (Cash on Delivery). */
const deliverAll = async (id: string, sellers: Who[]) => {
  for (const s of sellers) await deliver(id, s);
  await ok('patch', `/orders/${id}/payment`, 'admin', { status: 'paid' });
  await settled();
  const order = await Order.findById(id).lean();
  assert.equal(order?.paymentStatus, 'paid', 'paid once every part is delivered');
};
const adminCancel = (id: string, items?: Partial<Record<Name, number>>) =>
  ok('post', `/admin/orders/${id}/cancel`, 'admin', {
    reason: 'customer_request',
    override: true,
    description: 'Returned by the customer',
    ...(items && { items: Object.entries(items).map(([name, quantity]) => ({ productId: products[name as Name], quantity })) }),
  });

const overview = async (who: Who, query = 'range=30d') => (await ok('get', `/seller/analytics/overview?${query}`, who)).analytics;
const money = async (who: Who, query?: string) => (await overview(who, query)).money.current;

describe('commission', () => {
  it('records the rate that applies on each seller’s part when the order is placed, and never changes it later', async () => {
    const order = await place({ phone: 1, novel: 1, mug: 1 });
    const parts = (await Order.findById(order.id).lean())!.fulfillments as { seller?: unknown; commissionRate?: number }[];
    const rate = (who?: Who) => parts.find((p) => (who ? String(p.seller) === ids[who] : !p.seller))?.commissionRate;
    assert.deepEqual([rate('gadget'), rate('books'), rate()], [10, 5, undefined]);
    await ok('put', '/admin/commission', 'admin', { platformRate: 20 });
    const again = (await Order.findById(order.id).lean())!.fulfillments as { commissionRate?: number }[];
    assert.deepEqual(again.map((p) => p.commissionRate), parts.map((p) => p.commissionRate));
    // Never shown to the customer.
    const mine = await ok('get', `/orders/${order.id}`, 'rahim');
    assert.doesNotMatch(JSON.stringify(mine), /commissionRate/);
  });

  it('is set by admins only, within limits, and a shop can go back to the platform rate', async () => {
    assert.equal((await call('put', '/admin/commission', 'gadget', { platformRate: 1 })).status, 403);
    for (const platformRate of [-1, 51, 2.555, '10']) assert.equal((await call('put', '/admin/commission', 'admin', { platformRate })).status, 400, String(platformRate));
    const res = await ok('patch', `/admin/sellers/${ids.books}/commission`, 'admin', { rate: null });
    assert.deepEqual([res.rate, res.effectiveRate], [null, 10]);
    const { commission } = await ok('get', '/admin/commission', 'admin');
    assert.deepEqual([commission.platformRate, commission.sellersWithOwnRate], [10, 0]);
    assert.equal((await call('patch', `/admin/sellers/${ids.rahim}/commission`, 'admin', { rate: 3 })).status, 404);
    const list = await ok('get', '/admin/sellers?status=approved', 'admin');
    assert.ok(list.sellers.every((s: { commissionRate: unknown }) => s.commissionRate === null));
  });
});

describe('a seller with no orders', () => {
  it('sees zeros everywhere, and empty lists', async () => {
    const a = await overview('gadget');
    assert.deepEqual(a.money.current, {
      grossSales: 0,
      discounts: 0,
      refunds: 0,
      sellerRevenue: 0,
      platformFees: 0,
      otherDeductions: 0,
      netEarnings: 0,
      eligibleOrders: 0,
      averageOrderValue: 0,
      effectiveFeeRate: null,
      refundedOrders: 0,
    });
    assert.deepEqual(a.orders.current, { total: 0, completed: 0, pending: 0, cancelled: 0 });
    assert.deepEqual(a.changes, { sales: 0, orders: 0, averageOrderValue: 0, platformFees: 0, netEarnings: 0 });
    assert.deepEqual(a.commission, { currentRate: 10, source: 'platform', ordersWithoutRate: 0 });
    const sales = (await ok('get', '/seller/analytics/sales?range=7d', 'gadget')).analytics;
    assert.equal(sales.points.length, 7);
    assert.ok(sales.points.every((p: { revenue: number; orders: number }) => p.revenue === 0 && p.orders === 0));
    assert.deepEqual((await ok('get', '/seller/analytics/top-products', 'gadget')).analytics.products, []);
    assert.deepEqual((await ok('get', '/seller/analytics/recent-orders', 'gadget')).analytics.orders, []);
  });
});

describe('sales, fees and earnings', () => {
  it('counts only the seller’s own part of a multi-seller order, without shipping, at their own rate', async () => {
    const order = await place({ phone: 1, watch: 2, novel: 1 });
    await deliverAll(order.id, ['gadget', 'books']);
    const g = await overview('gadget');
    assert.deepEqual(
      [g.money.current.grossSales, g.money.current.sellerRevenue, g.money.current.platformFees, g.money.current.netEarnings, g.money.current.eligibleOrders, g.money.current.averageOrderValue],
      [1600, 1600, 160, 1440, 1, 1600],
    );
    assert.equal(g.money.current.effectiveFeeRate, 10);
    assert.deepEqual(g.orders.current, { total: 1, completed: 1, pending: 0, cancelled: 0 });
    const b = await money('books');
    assert.deepEqual([b.grossSales, b.platformFees, b.netEarnings], [500, 25, 475]);
    // Several products in one order: one order, every unit.
    const top = (await ok('get', '/seller/analytics/top-products?sort=units', 'gadget')).analytics.products;
    assert.deepEqual(
      top.map((p: { title: string; unitsSold: number; revenue: number; orders: number; stock: number }) => [p.title, p.unitsSold, p.revenue, p.orders, p.stock]),
      [
        ['Smart Watch', 2, 600, 1, 48],
        ['Galaxy Phone', 1, 1000, 1, 49],
      ],
    );
    const byRevenue = (await ok('get', '/seller/analytics/top-products?sort=revenue', 'gadget')).analytics.products;
    assert.deepEqual(byRevenue.map((p: { title: string; share: number }) => [p.title, p.share]), [['Galaxy Phone', 62.5], ['Smart Watch', 37.5]]);
  });

  it('leaves out orders that are not paid yet, and counts them as pending', async () => {
    await place({ phone: 1 });
    const two = await place({ watch: 1 });
    await ok('patch', `/seller/orders/${two.id}/status`, 'gadget', { status: 'confirmed' });
    const a = await overview('gadget');
    assert.equal(a.money.current.grossSales, 0);
    assert.deepEqual(a.orders.current, { total: 2, completed: 0, pending: 2, cancelled: 0 });
    const dist = (await ok('get', '/seller/analytics/orders', 'gadget')).analytics;
    assert.deepEqual([dist.total, dist.byGroup.pending, dist.byGroup.processing, dist.byStatus.confirmed], [2, 1, 1, 1]);
  });

  it('leaves out cancelled orders, and counts them as cancelled', async () => {
    const order = await place({ phone: 1 });
    await ok('post', `/orders/${order.id}/cancel`, 'rahim', { reason: 'changed_mind' });
    await settled();
    const a = await overview('gadget');
    assert.equal(a.money.current.grossSales, 0);
    assert.deepEqual(a.orders.current, { total: 1, completed: 0, pending: 0, cancelled: 1 });
    const recent = (await ok('get', '/seller/analytics/recent-orders', 'gadget')).analytics.orders;
    assert.deepEqual(recent.map((o: { status: string; paymentStatus: string }) => [o.status, o.paymentStatus]), [['cancelled', 'pending']]);
  });

  it('does not count items cancelled before payment', async () => {
    const order = await place({ phone: 1, watch: 2 });
    await ok('post', `/orders/${order.id}/cancel`, 'rahim', { reason: 'changed_mind', items: [{ productId: products.watch, quantity: 1 }] });
    await deliverAll(order.id, ['gadget']);
    const m = await money('gadget');
    assert.deepEqual([m.grossSales, m.refunds, m.sellerRevenue, m.platformFees], [1300, 0, 1300, 130]);
  });

  it('takes a partial refund off revenue and fees, and keeps the order in AOV', async () => {
    const order = await place({ phone: 1, watch: 2 });
    await deliverAll(order.id, ['gadget']);
    await adminCancel(order.id, { watch: 1 });
    const m = await money('gadget');
    assert.deepEqual([m.grossSales, m.refunds, m.sellerRevenue, m.platformFees, m.netEarnings, m.eligibleOrders, m.refundedOrders], [1600, 300, 1300, 130, 1170, 1, 1]);
    const dist = (await ok('get', '/seller/analytics/orders', 'gadget')).analytics;
    assert.equal(dist.refunded, 1);
    const top = (await ok('get', '/seller/analytics/top-products', 'gadget')).analytics.products;
    assert.deepEqual(top.find((p: { title: string }) => p.title === 'Smart Watch').unitsSold, 1);
  });

  it('leaves a fully refunded order out of revenue, fees and AOV', async () => {
    const kept = await place({ phone: 1 });
    await deliverAll(kept.id, ['gadget']);
    const gone = await place({ watch: 2 }, 'karim');
    await deliverAll(gone.id, ['gadget']);
    await adminCancel(gone.id, { watch: 2 });
    const m = await money('gadget');
    assert.deepEqual([m.grossSales, m.refunds, m.sellerRevenue, m.platformFees, m.eligibleOrders, m.averageOrderValue, m.refundedOrders], [1600, 600, 1000, 100, 1, 1000, 1]);
    assert.equal((await Order.findById(gone.id).lean())?.paymentStatus, 'paid');
  });

  it('takes the seller’s coupon share off revenue before the fee', async () => {
    const order = await place({ phone: 1, watch: 1 });
    await deliverAll(order.id, ['gadget']);
    // The coupon share as checkout records it (services/fulfillments.ts).
    await Order.updateOne({ _id: order.id }, { $set: { 'fulfillments.0.discount': 130 } });
    const m = await money('gadget');
    assert.deepEqual([m.grossSales, m.discounts, m.sellerRevenue, m.platformFees, m.netEarnings], [1300, 130, 1170, 117, 1053]);
  });

  it('charges no fee on orders placed before commissions were recorded, and says how many there are', async () => {
    const order = await place({ phone: 1 });
    await deliverAll(order.id, ['gadget']);
    await Order.collection.updateOne({ _id: new mongoose.Types.ObjectId(order.id) }, { $unset: { 'fulfillments.0.commissionRate': 1 } });
    const a = await overview('gadget');
    assert.deepEqual([a.money.current.sellerRevenue, a.money.current.platformFees, a.commission.ordersWithoutRate], [1000, 0, 1]);
  });

  it('never counts failed or pending payments', async () => {
    const order = await place({ phone: 1 });
    await deliverAll(order.id, ['gadget']);
    await Order.updateOne({ _id: order.id }, { $set: { paymentStatus: 'failed' } });
    assert.equal((await money('gadget')).grossSales, 0);
    await Order.updateOne({ _id: order.id }, { $set: { paymentStatus: 'pending' } });
    assert.equal((await money('gadget')).grossSales, 0);
  });
});

describe('periods', () => {
  const daysAgo = (n: number) => new Date(Date.now() - n * DAY_MS);
  const paidAgo = async (id: string, n: number) => Order.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { paidAt: daysAgo(n), createdAt: daysAgo(n) } });

  it('counts a sale on the day it was paid, and compares with the period before', async () => {
    const recent = await place({ phone: 1 });
    await deliverAll(recent.id, ['gadget']);
    const older = await place({ watch: 1 });
    await deliverAll(older.id, ['gadget']);
    await paidAgo(older.id, 10);
    const week = await overview('gadget', 'range=7d');
    assert.deepEqual([week.money.current.sellerRevenue, week.money.previous.sellerRevenue, week.changes.sales], [1000, 300, 233.3]);
    assert.deepEqual([week.orders.current.total, week.orders.previous.total], [1, 1]);
    assert.equal((await money('gadget', 'range=30d')).sellerRevenue, 1300);
    assert.equal((await money('gadget', 'range=today')).sellerRevenue, 1000);
    assert.equal((await money('gadget', 'range=yesterday')).sellerRevenue, 0);
    const day = dayOf(daysAgo(10).getTime());
    assert.equal((await money('gadget', `range=custom&from=${day}&to=${day}`)).sellerRevenue, 300);
    // No previous sales: the change can't be said.
    await paidAgo(older.id, 100);
    assert.equal((await overview('gadget', 'range=7d')).changes.sales, null);
  });

  it('puts each sale in its day on the chart, in Bangladesh time', async () => {
    const order = await place({ phone: 1 });
    await deliverAll(order.id, ['gadget']);
    await paidAgo(order.id, 3);
    const { points, unit, total, orders } = (await ok('get', '/seller/analytics/sales?range=7d', 'gadget')).analytics;
    assert.equal(unit, 'day');
    assert.deepEqual([total, orders], [1000, 1]);
    const hit = points.find((p: { revenue: number }) => p.revenue > 0);
    assert.equal(dayOf(Date.parse(hit.start)), dayOf(daysAgo(3).getTime()));
    assert.equal((await ok('get', '/seller/analytics/sales?range=90d', 'gadget')).analytics.unit, 'week');
    assert.equal((await ok('get', '/seller/analytics/sales?range=custom&from=2025-01-01&to=2025-12-31', 'gadget')).analytics.points.length, 12);
  });

  it('works out equal previous periods and calendar months', () => {
    const now = new Date('2026-03-15T06:00:00Z'); // 12:00 in Dhaka
    const w = analyticsWindow('7d', {}, now);
    assert.equal(w.start.toISOString(), '2026-03-08T18:00:00.000Z');
    assert.equal(w.end.getTime() - w.start.getTime(), w.prevEnd.getTime() - w.prevStart.getTime());
    assert.equal(w.prevEnd.getTime() <= w.start.getTime(), true);
    const last = analyticsWindow('last_month', {}, now);
    assert.deepEqual([last.start.toISOString(), last.end.toISOString(), last.prevStart.toISOString()], ['2026-01-31T18:00:00.000Z', '2026-02-28T18:00:00.000Z', '2025-12-31T18:00:00.000Z']);
    assert.equal(last.buckets.length, 28);
    const year = analyticsWindow('this_year', {}, now);
    assert.deepEqual([year.unit, year.buckets.length], ['week', 11]);
    const custom = analyticsWindow('custom', { from: '2025-01-01', to: '2025-12-31' }, now);
    assert.deepEqual([custom.unit, custom.buckets.length, custom.prevStart.toISOString()], ['month', 12, '2024-01-01T18:00:00.000Z']);
  });
});

describe('who can see what', () => {
  it('shows a seller only their own shop, whatever they send', async () => {
    const order = await place({ phone: 1, novel: 1 });
    await deliverAll(order.id, ['gadget', 'books']);
    const books = await ok('get', '/seller/analytics/recent-orders', 'books');
    assert.deepEqual(books.analytics.orders.map((o: { amount: number; items: { title: string }[] }) => [o.amount, o.items.map((i) => i.title)]), [[500, ['Bengali Novel']]]);
    assert.doesNotMatch(JSON.stringify(books), /Galaxy Phone|House 12|8801712345678|rahim/);
    const top = (await ok('get', '/seller/analytics/top-products', 'books')).analytics.products;
    assert.deepEqual(top.map((p: { title: string }) => p.title), ['Bengali Novel']);
    // No way to name another shop.
    assert.equal((await call('get', `/seller/analytics/overview?sellerId=${ids.gadget}`, 'books')).status, 400);
    assert.equal((await call('get', '/seller/analytics/overview', 'rahim')).status, 403);
    assert.equal((await call('get', '/seller/analytics/overview', 'admin')).status, 403);
    assert.equal((await call('get', '/seller/analytics/overview')).status, 401);
  });

  it('checks the date filters', async () => {
    const today = dayOf(Date.now());
    const tomorrow = dayOf(Date.now() + DAY_MS);
    for (const q of ['range=week', 'range=custom', `range=custom&from=${today}`, `range=custom&from=${today}&to=2020-01-01`, `range=custom&from=${today}&to=${tomorrow}`, 'range=custom&from=2020-01-01&to=2023-01-01', 'range=custom&from=2026-02-30&to=2026-03-01', `range=7d&from=${today}`, 'range=7d&sort=units']) {
      const res = await call('get', `/seller/analytics/overview?${q}`, 'gadget');
      assert.equal(res.status, 400, q);
    }
    assert.equal((await call('get', '/seller/analytics/top-products?sort=price', 'gadget')).status, 400);
    assert.equal((await call('get', `/seller/analytics/overview?range=custom&from=${today}&to=${today}`, 'gadget')).status, 200);
  });
});
