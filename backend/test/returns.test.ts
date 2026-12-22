// Returning delivered items (docs/RETURNS.md): the whole workflow through the real endpoints, the money (refund,
// coupon share, seller analytics), the stock, the rules of who may do what, and the return window.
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
for (const name of ['EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'CLIENT_URL', 'JWT_SECRET', 'RETURN_WINDOW_DAYS']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Order } = await import('../src/models/Order.ts');
const { default: Notification } = await import('../src/models/Notification.ts');
const { default: InventoryTransaction } = await import('../src/models/InventoryTransaction.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');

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
const MODELS = [User, Product, Order, Notification, InventoryTransaction, EmailJob] as unknown as mongoose.Model<unknown>[];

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
});

const place = async (cart: Partial<Record<Name, number>>, who: Who = 'rahim') => {
  const items = Object.entries(cart).map(([name, quantity]) => ({ productId: products[name as Name], quantity }));
  const { order } = await ok('post', '/orders', who, { items, addressId: addresses[who], paymentMethod: 'cod' });
  await settled();
  return order as { id: string; fulfillments: { id: string; seller?: string }[] };
};
const STEPS = ['confirmed', 'processing', 'packed', 'shipped', 'out_for_delivery', 'delivered'];
const deliver = async (id: string, seller: Who) => {
  for (const status of STEPS) await ok('patch', `/seller/orders/${id}/status`, seller, { status });
  await settled();
};
const paid = async (id: string) => {
  await ok('patch', `/orders/${id}/payment`, 'admin', { status: 'paid' });
  await settled();
};
const partOf = async (id: string, seller?: Who) => {
  const order = (await Order.findById(id).lean())!;
  return String(order.fulfillments.find((f) => (seller ? String(f.seller) === ids[seller] : !f.seller))!._id);
};
const ask = (id: string, fulfillmentId: string, items: Partial<Record<Name, number>>, who: Who = 'rahim', extra: object = {}) =>
  call('post', `/orders/${id}/returns`, who, {
    fulfillmentId,
    items: Object.entries(items).map(([name, quantity]) => ({ productId: products[name as Name], quantity })),
    reason: 'damaged',
    ...extra,
  });
const lastReturn = async (id: string) => (await Order.findById(id).lean())!.returns.at(-1)!;
const answer = (who: Who, id: string, returnId: string, body: object) => call('patch', `/${who === 'admin' ? 'admin' : 'seller'}/orders/${id}/returns/${returnId}`, who, body);
const stock = async (name: Name) => ((await Product.findById(products[name]).lean()) as { stock: number }).stock;
const revenue = async (who: Who) => (await ok('get', '/seller/analytics/overview?range=30d', who)).analytics.money.current;

describe('a return from asking to the refund', () => {
  it('goes requested → approved → completed: units, refund, stock, notifications and seller analytics follow', async () => {
    const order = await place({ phone: 2, watch: 1, novel: 1 });
    await deliver(order.id, 'gadget');
    await deliver(order.id, 'books');
    await paid(order.id);
    const gadgetPart = await partOf(order.id, 'gadget');

    const res = await ask(order.id, gadgetPart, { phone: 1 }, 'rahim', { description: 'Cracked screen' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const r = res.body.order.returns[0];
    assert.equal(r.status, 'requested');
    assert.equal(r.shopName, 'Gadget House');
    assert.deepEqual(r.items.map((i: { quantity: number; price: number }) => [i.quantity, i.price]), [[1, 1000]]);
    assert.equal(r.refund, null);
    assert.ok(res.body.order.fulfillments.find((f: { id: string }) => f.id === gadgetPart).returnUntil);
    // Nobody's account id in what the customer gets.
    assert.doesNotMatch(JSON.stringify(r), new RegExp(`${ids.rahim}|${ids.gadget}`));
    await settled();
    assert.ok(await Notification.exists({ user: ids.gadget, type: 'return_requested' }), 'the seller hears about it');
    assert.ok(await Notification.exists({ user: ids.rahim, type: 'return_requested' }), 'the customer gets a copy');
    assert.equal(await Notification.countDocuments({ user: ids.books, type: 'return_requested' }), 0, 'not the other shop');

    // Nothing changes before the items are back.
    assert.equal(await stock('phone'), 48);
    assert.equal((await revenue('gadget')).sellerRevenue, 2300);

    const approved = await answer('gadget', order.id, r.id, { decision: 'approve', note: 'Please send it in its box' });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    assert.equal(approved.body.order.returns[0].status, 'approved');
    assert.equal(approved.body.order.returns[0].refundStatus, null);
    const done = await answer('gadget', order.id, r.id, { decision: 'complete', restock: true });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    await settled();

    const saved = (await Order.findById(order.id).lean())!;
    const ret = saved.returns[0];
    assert.equal(ret.status, 'completed');
    assert.deepEqual(ret.history.map((h) => [h.status, h.role]), [['requested', 'customer'], ['approved', 'seller'], ['completed', 'seller']]);
    assert.deepEqual([ret.amount, ret.refund?.status, ret.refund?.amount], [1000, 'pending', 1000]);
    assert.equal(saved.refundAmount, 1000);
    assert.equal(saved.items.find((i) => String(i.product) === products.phone)!.returnedQuantity, 1);
    assert.equal(saved.fulfillments.find((f) => String(f._id) === gadgetPart)!.status, 'delivered', 'one phone and the watch are kept');
    assert.equal(await stock('phone'), 49, 'back in stock');
    const moved = await InventoryTransaction.findOne({ reason: 'ORDER_RETURNED' }).lean();
    assert.deepEqual([moved?.quantity, moved?.previousStock, moved?.newStock], [1, 48, 49]);
    assert.ok(await Notification.exists({ user: ids.rahim, type: 'return_completed' }));
    assert.ok(await Notification.exists({ user: ids.admin, type: 'return_completed' }), 'admins: a refund to send');

    // The overview of the seller: the phone is a refund now; the other shop is untouched.
    const m = await revenue('gadget');
    assert.deepEqual([m.grossSales, m.refunds, m.sellerRevenue, m.refundedOrders], [2300, 1000, 1300, 1]);
    assert.equal((await revenue('books')).sellerRevenue, 500);
    const top = (await ok('get', '/seller/analytics/top-products?sort=units', 'gadget')).analytics.products;
    assert.deepEqual(top.map((p: { title: string; unitsSold: number }) => [p.title, p.unitsSold]), [['Galaxy Phone', 1], ['Smart Watch', 1]]);

    // An admin sends the money.
    const sent = await call('patch', `/admin/orders/${order.id}/returns/${r.id}/refund`, 'admin', { status: 'refunded', reference: 'BK-123' });
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.equal(sent.body.order.returns[0].refund.status, 'refunded');
    assert.equal(sent.body.order.paymentStatus, 'paid', 'most of the order was kept');
    await settled();
    assert.ok(await Notification.exists({ user: ids.rahim, type: 'payment_refunded' }));
    assert.equal((await call('patch', `/admin/orders/${order.id}/returns/${r.id}/refund`, 'admin', { status: 'refunded' })).status, 409);
  });

  it('gives the returned items’ share of the coupon back, and returns the whole package at the end', async () => {
    const order = await place({ phone: 2, watch: 1 });
    // A coupon of ৳230 on this package (what checkout would have written).
    await Order.updateOne({ _id: order.id }, { $set: { 'fulfillments.0.discount': 230, discount: 230, total: 2070, itemsTotal: 2300 } });
    await deliver(order.id, 'gadget');
    await paid(order.id);
    const part = await partOf(order.id, 'gadget');

    let res = await ask(order.id, part, { phone: 1 });
    let r = res.body.order.returns[0];
    await answer('gadget', order.id, r.id, { decision: 'approve' });
    await answer('gadget', order.id, r.id, { decision: 'complete' });
    let saved = (await Order.findById(order.id).lean())!;
    // ⌊230 × 1000 / 2300⌋ = 100 of the coupon belonged to the phone.
    assert.deepEqual([saved.returns[0].amount, saved.fulfillments[0].discount], [900, 130]);
    assert.equal((await revenue('gadget')).sellerRevenue, 1170, '2300 − 130 coupon − 1000 returned');

    res = await ask(order.id, part, { phone: 1, watch: 1 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    r = res.body.order.returns[1];
    await answer('gadget', order.id, r.id, { decision: 'approve' });
    await answer('gadget', order.id, r.id, { decision: 'complete', restock: false });
    await settled();
    saved = (await Order.findById(order.id).lean())!;
    assert.deepEqual([saved.returns[1].amount, saved.fulfillments[0].discount], [1170, 0], 'the rest of the coupon goes with the last items');
    assert.equal(saved.refundAmount, 2070, 'everything paid comes back');
    assert.equal(saved.fulfillments[0].status, 'returned');
    assert.equal(saved.status, 'delivered');
    assert.equal(await stock('watch'), 49, 'kept out of stock: not restocked');
    assert.equal((await revenue('gadget')).sellerRevenue, 0);

    for (const ret of saved.returns) await ok('patch', `/admin/orders/${order.id}/returns/${ret._id}/refund`, 'admin', { status: 'refunded' });
    assert.equal((await Order.findById(order.id).lean())!.paymentStatus, 'refunded', 'nothing kept and every refund sent');
  });

  it('lets ShopSphere decide about its own products, and lists returns for admins', async () => {
    const order = await place({ mug: 2 });
    await ok('patch', `/orders/${order.id}/status`, 'admin', { status: 'shipped' });
    await ok('patch', `/orders/${order.id}/status`, 'admin', { status: 'delivered' });
    await settled();
    const res = await ask(order.id, await partOf(order.id), { mug: 1 }, 'rahim', { reason: 'other', description: 'Wrong colour' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    await settled();
    assert.ok(await Notification.exists({ user: ids.admin, type: 'return_requested' }));
    const r = res.body.order.returns[0];
    assert.equal((await answer('gadget', order.id, r.id, { decision: 'approve' })).status, 404, 'not a seller’s package');
    const list = await ok('get', '/admin/returns?status=requested', 'admin');
    assert.deepEqual([list.total, list.open, list.returns[0].order.id, list.returns[0].customerName], [1, 1, order.id, 'Rahim Test']);
    assert.equal((await answer('admin', order.id, r.id, { decision: 'reject' })).status, 400, 'a rejection needs a note');
    const rejected = await answer('admin', order.id, r.id, { decision: 'reject', note: 'Used item' });
    assert.equal(rejected.body.order.returns[0].status, 'rejected');
    assert.equal((await ok('get', '/admin/returns', 'admin')).open, 0);
    // A rejected return frees the units: they can be asked for again.
    assert.equal((await ask(order.id, await partOf(order.id), { mug: 2 })).status, 200);
    assert.equal((await call('get', '/admin/returns', 'gadget')).status, 403);
  });
});

describe('what can be returned', () => {
  it('only what was delivered and kept, once, within the return window, by the customer of the order', async () => {
    const order = await place({ phone: 2, novel: 1 });
    const part = await partOf(order.id, 'gadget');
    assert.equal((await ask(order.id, part, { phone: 1 })).status, 409, 'not delivered yet');
    await deliver(order.id, 'gadget');

    assert.equal((await ask(order.id, part, { phone: 3 })).status, 409, 'more than were bought');
    assert.equal((await ask(order.id, part, { novel: 1 })).status, 404, 'not in this package');
    assert.equal((await ask(order.id, part, { phone: 1 }, 'karim')).status, 404, 'someone else’s order');
    assert.equal((await ask(order.id, part, { phone: 1 }, 'rahim', { reason: 'other' })).status, 400, '"other" needs a description');
    assert.equal((await ask(order.id, part, { phone: 1 }, 'rahim', { reason: 'broken' })).status, 400);
    assert.equal((await call('post', `/orders/${order.id}/returns`, 'rahim', { fulfillmentId: part, items: [], reason: 'damaged' })).status, 400);

    const first = await ask(order.id, part, { phone: 2 }, 'rahim', { requestId: 'return-request-0001' });
    assert.equal(first.status, 200);
    const again = await ask(order.id, part, { phone: 2 }, 'rahim', { requestId: 'return-request-0001' });
    assert.equal(again.status, 200, 'the same request twice');
    assert.equal((await Order.findById(order.id).lean())!.returns.length, 1, 'saved once');
    assert.equal((await ask(order.id, part, { phone: 1 })).status, 409, 'already in a return');

    const r = await lastReturn(order.id);
    assert.equal((await answer('books', order.id, String(r._id), { decision: 'approve' })).status, 404, 'another shop');
    assert.equal((await answer('gadget', order.id, String(r._id), { decision: 'complete' })).status, 409, 'approve first');
    assert.equal((await answer('gadget', order.id, String(r._id), { decision: 'approve', restock: true })).status, 400, 'restock only on completion');
    assert.equal((await call('patch', `/seller/orders/${order.id}/returns/${r._id}`, 'rahim', { decision: 'approve' })).status, 403);
    assert.equal((await call('patch', `/admin/orders/${order.id}/returns/${r._id}/refund`, 'admin', { status: 'refunded' })).status, 409, 'nothing came back yet');

    // The window: 7 days after delivery.
    const order2 = await place({ watch: 1 });
    await deliver(order2.id, 'gadget');
    await Order.updateOne({ _id: order2.id }, { $set: { 'fulfillments.0.statusHistory.$[e].at': new Date(Date.now() - 8 * 86_400_000) } }, { arrayFilters: [{ 'e.status': 'delivered' }] });
    const late = await ask(order2.id, await partOf(order2.id, 'gadget'), { watch: 1 });
    assert.equal(late.status, 409);
    assert.match(late.body.errors.status, /7 days after delivery/);
  });

  it('keeps what is in a return out of an admin’s cancellation of delivered items', async () => {
    const order = await place({ phone: 2 });
    await deliver(order.id, 'gadget');
    await paid(order.id);
    await ask(order.id, await partOf(order.id, 'gadget'), { phone: 2 });
    const res = await call('post', `/admin/orders/${order.id}/cancel`, 'admin', {
      reason: 'customer_request',
      override: true,
      description: 'Customer called',
      items: [{ productId: products.phone, quantity: 1 }],
    });
    assert.equal(res.status, 409, JSON.stringify(res.body));
  });
});
