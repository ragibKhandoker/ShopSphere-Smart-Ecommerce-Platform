// Seller order management: who sees what, moving an order along, cancelling, orders with several
// sellers, filters, statistics and emails (docs/SELLER_ORDERS.md).
//
//   npm test
//
// In-memory MongoDB. No mail server: the emails are checked as the jobs that wait to be sent.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { SellerOrderDetails } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: '100000',
  SELLER_ORDER_RATE_LIMIT: '100000',
  STORE_STATS_CACHE_SECONDS: '0',
});
for (const name of ['EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'CLIENT_URL', 'JWT_SECRET']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: Coupon } = await import('../src/models/Coupon.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { default: Order } = await import('../src/models/Order.ts');
const { default: Product } = await import('../src/models/Product.js');
const { default: User } = await import('../src/models/User.js');
const { addMissingFulfillments, newFulfillments, orderStatusOf } = await import('../src/services/fulfillments.ts');
const { renderEmail } = await import('../src/views/emails/index.ts');

type Who = 'rahim' | 'karim' | 'gadget' | 'books' | 'admin';
const ids = {} as Record<Who, string>;
const tokens = {} as Record<Who, string>;
const addresses = {} as Record<Who, string>;
/** Products: two of Gadget House, one of Book Corner, one of ShopSphere itself. */
const products = {} as Record<'phone' | 'watch' | 'novel' | 'own', string>;

let mongod: MongoMemoryServer;

const address = (fullName: string) => ({
  fullName,
  phone: '+8801712345678',
  street: 'House 12, Road 5',
  city: 'Dhaka',
  state: 'Dhaka',
  postalCode: '1212',
  country: 'Bangladesh',
  isDefault: true,
});

const PEOPLE: Record<Who, { name: string; role: string; shop?: string }> = {
  rahim: { name: 'Rahim Ahmed', role: 'customer' },
  karim: { name: 'Karim Uddin', role: 'customer' },
  gadget: { name: 'Gazi Seller', role: 'seller', shop: 'Gadget House' },
  books: { name: 'Bina Seller', role: 'seller', shop: 'Book Corner' },
  admin: { name: 'Admin User', role: 'admin' },
};

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([User.init(), Order.init(), Product.init(), EmailJob.init(), Coupon.init()]);
  for (const [who, { name, role, shop }] of Object.entries(PEOPLE) as [Who, (typeof PEOPLE)[Who]][]) {
    const email = `${who}@example.com`;
    const user = await User.create({
      name,
      email,
      password: 'Secret123',
      role,
      isEmailVerified: true,
      addresses: [address(name)],
      ...(shop && { seller: { shopName: shop, slug: shop.toLowerCase().replace(' ', '-'), status: 'approved', businessType: 'individual', appliedAt: new Date() } }),
    });
    ids[who] = String(user._id);
    addresses[who] = String((user.addresses as unknown as { _id: unknown }[])[0]._id);
    const res = await request(app).post('/api/v1/auth/login').send({ email, password: 'Secret123' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[who] = res.body.data.accessToken;
  }
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

const STOCK = 20;
beforeEach(async () => {
  await settled();
  await Promise.all([Order.deleteMany({}), Product.deleteMany({}), EmailJob.deleteMany({}), Coupon.deleteMany({})]);
  const make = async (name: keyof typeof products, title: string, price: number, seller?: Who, sku?: string) => {
    const p = await Product.create({ title, brand: 'Generic', category: 'phones', price, stock: STOCK, image: 'https://example.com/p.jpg', ...(seller && { seller: ids[seller] }), ...(sku && { sku }) });
    products[name] = String(p._id);
  };
  await make('phone', 'Galaxy Phone', 1000, 'gadget', 'GH-1');
  await make('watch', 'Smart Watch', 300, 'gadget');
  await make('novel', 'Bengali Novel', 500, 'books');
  await make('own', 'ShopSphere Mug', 200);
});

// ---------- Calls ----------

type Method = 'get' | 'post' | 'put' | 'patch';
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
const refused = async (status: number, code: string, method: Method, url: string, who?: Who, body?: object) => {
  const res = await call(method, url, who, body);
  assert.deepEqual([res.status, res.body.code], [status, code], `${method} ${url}: ${JSON.stringify(res.body)}`);
  return res.body;
};

type Cart = Partial<Record<keyof typeof products, number>>;
const place = async (cart: Cart = { phone: 1 }, who: Who = 'rahim', extra: object = {}) => {
  const items = Object.entries(cart).map(([name, quantity]) => ({ productId: products[name as keyof typeof products], quantity }));
  return (await ok('post', '/orders', who, { items, addressId: addresses[who], paymentMethod: 'cod', ...extra })).order;
};
const move = async (id: string, status: string, who: Who = 'gadget', extra: object = {}): Promise<SellerOrderDetails> =>
  (await ok('patch', `/seller/orders/${id}/status`, who, { status, ...extra })).order;
const STEPS = ['confirmed', 'processing', 'packed', 'shipped', 'out_for_delivery', 'delivered'];
/** Moves a seller's part along, step by step, up to `status`. */
const moveTo = async (id: string, status: string, who: Who = 'gadget') => {
  for (const step of STEPS.slice(0, STEPS.indexOf(status) + 1)) await move(id, step, who);
};
const cancel = (id: string, who: Who = 'gadget', description = 'The last one is damaged') => ok('post', `/seller/orders/${id}/cancel`, who, { reason: 'out_of_stock', description });
const adminCancel = (id: string, body: object = {}) => call('post', `/admin/orders/${id}/cancel`, 'admin', { reason: 'customer_request', ...body });
const list = async (query = '', who: Who = 'gadget') => ok('get', `/seller/orders${query}`, who);
const numbers = async (query: string, who: Who = 'gadget') => (await list(query, who)).orders.map((o: { orderNumber: string }) => o.orderNumber);
const details = async (id: string, who: Who = 'gadget'): Promise<SellerOrderDetails> => (await ok('get', `/seller/orders/${id}`, who)).order;
const forCustomer = async (id: string, who: Who = 'rahim') => (await ok('get', `/orders/${id}`, who)).order;
const stockOf = async (name: keyof typeof products) => (await Product.findById(products[name]).lean())!.stock;
const admin = (id: string, body: object) => call('patch', `/orders/${id}/status`, 'admin', body);

/** Waits until the emails of the last changes are queued. */
const settled = async () => {
  for (let i = 0; i < 300 && (await Order.exists({ 'pendingEmails.0': { $exists: true } })); i++) await new Promise((r) => setTimeout(r, 10));
};
interface Job {
  key: string;
  to: string;
  template: string;
  data: Record<string, unknown>;
}
const emails = async () => {
  await settled();
  return (await EmailJob.find().sort({ _id: 1 }).lean()) as unknown as Job[];
};

// ---------- Who sees what ----------

describe('what a seller sees', () => {
  it('lists orders of their products, newest first, with what the list needs', async () => {
    const first = await place({ phone: 2, watch: 1 });
    const second = await place({ watch: 1 }, 'karim');
    const body = await list();
    assert.deepEqual(body.orders.map((o: { id: string }) => o.id), [second.id, first.id]);
    assert.equal(body.total, 2);
    const order = body.orders[1];
    assert.equal(order.subtotal, 2300);
    assert.equal(order.customerName, 'Rahim Ahmed');
    assert.equal(order.city, 'Dhaka');
    assert.deepEqual([order.status, order.paymentStatus, order.paymentMethod], ['pending', 'pending', 'cod']);
    assert.deepEqual(order.nextStatuses, ['confirmed']);
    assert.deepEqual(order.items.map((i: { title: string; quantity: number; price: number }) => [i.title, i.quantity, i.price]), [['Galaxy Phone', 2, 1000], ['Smart Watch', 1, 300]]);
    assert.equal(order.customerEmail, 'rahim@example.com');
    assert.ok(!/phone|street/i.test(JSON.stringify({ ...order, items: [] })), 'no phone number or street in the list');
  });

  it('another seller’s order doesn’t exist for them', async () => {
    const { id } = await place({ phone: 1 });
    assert.deepEqual((await list('', 'books')).orders, []);
    await refused(404, 'NOT_FOUND', 'get', `/seller/orders/${id}`, 'books');
    await refused(404, 'NOT_FOUND', 'get', `/seller/orders/${id}/history`, 'books');
    await refused(404, 'NOT_FOUND', 'patch', `/seller/orders/${id}/status`, 'books', { status: 'confirmed' });
    await refused(404, 'NOT_FOUND', 'post', `/seller/orders/${id}/cancel`, 'books', { reason: 'unavailable' });
    await refused(404, 'NOT_FOUND', 'get', `/seller/orders/${new mongoose.Types.ObjectId()}`, 'gadget');
    await refused(404, 'NOT_FOUND', 'get', '/seller/orders/nope', 'gadget');
    assert.equal((await details(id)).status, 'pending');
  });

  it('is for sellers only', async () => {
    const { id } = await place();
    for (const [method, url, body] of [
      ['get', '/seller/orders'],
      ['get', '/seller/orders/stats'],
      ['get', `/seller/orders/${id}`],
      ['get', `/seller/orders/${id}/history`],
      ['patch', `/seller/orders/${id}/status`, { status: 'confirmed' }],
      ['post', `/seller/orders/${id}/cancel`, { reason: 'unavailable' }],
    ] as [Method, string, object?][]) {
      await refused(401, 'NO_TOKEN', method, url, undefined, body);
      await refused(403, 'FORBIDDEN', method, url, 'rahim', body);
      await refused(403, 'FORBIDDEN', method, url, 'admin', body);
    }
  });

  it('shows how to reach the customer only while there is something to deliver', async () => {
    const { id } = await place({ phone: 1 });
    const open = await details(id);
    assert.deepEqual([open.deliverTo.phone, open.deliverTo.street, open.items[0].sku], ['+8801712345678', 'House 12, Road 5', 'GH-1']);
    assert.equal(open.customerEmail, 'rahim@example.com');
    await moveTo(id, 'delivered');
    const done = await details(id);
    assert.deepEqual([done.deliverTo.phone, done.deliverTo.street, done.deliverTo.city], [undefined, undefined, 'Dhaka']);
    assert.ok(!JSON.stringify([done, await list()]).includes('@example.com'));
    const cancelled = await place({ phone: 1 });
    await cancel(cancelled.id);
    assert.equal((await details(cancelled.id)).customerEmail, null);
  });
});

// ---------- Moving along ----------

describe('changing the status', () => {
  it('goes step by step to delivered, and keeps every step', async () => {
    const { id } = await place();
    for (const step of STEPS) {
      const order = await move(id, step, 'gadget', step === 'confirmed' ? { note: ' Called  the customer ' } : {});
      assert.equal(order.status, step);
    }
    const { history } = await ok('get', `/seller/orders/${id}/history`, 'gadget');
    assert.deepEqual(history.map((e: { status: string }) => e.status), ['pending', ...STEPS]);
    assert.deepEqual(history.map((e: { from: string | null }) => e.from), [null, 'pending', ...STEPS.slice(0, -1)]);
    assert.deepEqual(history.map((e: { by: string }) => e.by), ['customer', ...STEPS.map(() => 'seller')]);
    assert.equal(history[1].note, 'Called the customer');
    const saved = await Order.findById(id).lean();
    assert.equal(String(saved!.fulfillments[0].statusHistory[1].updatedBy), ids.gadget);
    assert.deepEqual((await details(id)).nextStatuses, []);
  });

  it('out for delivery may be skipped, no other step', async () => {
    const { id } = await place();
    await moveTo(id, 'shipped');
    assert.deepEqual((await details(id)).nextStatuses, ['out_for_delivery', 'delivered', 'delivery_failed']);
    assert.equal((await move(id, 'delivered')).status, 'delivered');
  });

  it('refuses steps that don’t follow, and changes nothing', async () => {
    const { id } = await place();
    const status = (to: string) => refused(409, 'CONFLICT', 'patch', `/seller/orders/${id}/status`, 'gadget', { status: to });
    for (const to of ['processing', 'packed', 'shipped', 'out_for_delivery', 'delivered']) await status(to);
    assert.match((await status('shipped')).message, /pending, so it can only be moved to: confirmed/);
    await move(id, 'confirmed');
    await status('confirmed');
    for (const to of ['pending', 'cancelled', 'returned', 'placed', 'lost']) {
      await refused(400, 'VALIDATION_ERROR', 'patch', `/seller/orders/${id}/status`, 'gadget', { status: to });
    }
    assert.deepEqual((await details(id)).history.map((e) => e.status), ['pending', 'confirmed']);
    for (const to of ['processing', 'packed', 'shipped', 'delivered']) await move(id, to);
    for (const to of ['processing', 'shipped', 'delivered']) await status(to);
  });

  it('a cancelled or returned one can’t be moved', async () => {
    const { id } = await place();
    await cancel(id);
    for (const to of ['confirmed', 'shipped', 'delivered']) await refused(409, 'CONFLICT', 'patch', `/seller/orders/${id}/status`, 'gadget', { status: to });
    const other = await place();
    await Order.updateOne({ _id: other.id }, { $set: { 'fulfillments.0.status': 'returned' } });
    await refused(409, 'CONFLICT', 'patch', `/seller/orders/${other.id}/status`, 'gadget', { status: 'delivered' });
    await refused(409, 'CONFLICT', 'post', `/seller/orders/${other.id}/cancel`, 'gadget', { reason: 'unavailable' });
  });

  it('of the same change sent several times at once, one counts', async () => {
    const { id } = await place();
    const results = await Promise.all([1, 2, 3, 4].map(() => call('patch', `/seller/orders/${id}/status`, 'gadget', { status: 'confirmed' })));
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409, 409, 409]);
    assert.equal((await details(id)).history.length, 2);
    assert.equal((await emails()).filter((e) => e.key.includes(':confirmed:')).length, 1);
  });

  it('keeps the tracking details of a shipped parcel, and refuses wrong ones', async () => {
    const { id } = await place();
    await moveTo(id, 'packed');
    const bad = await refused(400, 'VALIDATION_ERROR', 'patch', `/seller/orders/${id}/status`, 'gadget', { status: 'shipped', shipment: { trackingUrl: 'javascript:alert(1)' } });
    assert.ok(bad.errors['shipment.trackingUrl']);
    const shipment = { courier: 'Pathao', trackingNumber: 'PT-1', trackingUrl: 'https://pathao.example/PT-1', estimatedDelivery: '2099-01-31' };
    assert.deepEqual((await move(id, 'shipped', 'gadget', { shipment })).shipment, shipment);
    assert.deepEqual((await forCustomer(id)).fulfillments[0].shipment, shipment);
  });

  it('payment status and prices can’t be sent along', async () => {
    const { id } = await place();
    for (const extra of [{ paymentStatus: 'paid' }, { subtotal: 1 }, { items: [] }, { seller: ids.books }, { fulfillmentId: id }]) {
      const body = await refused(400, 'VALIDATION_ERROR', 'patch', `/seller/orders/${id}/status`, 'gadget', { status: 'confirmed', ...extra });
      assert.deepEqual(Object.keys(body.errors), Object.keys(extra));
    }
    await refused(403, 'FORBIDDEN', 'patch', `/orders/${id}/payment`, 'gadget', { status: 'paid' });
    await refused(403, 'FORBIDDEN', 'patch', `/orders/${id}/status`, 'gadget', { status: 'shipped' });
    assert.equal((await details(id)).status, 'pending');
  });
});

describe('payment', () => {
  it('stays open when the seller delivers, until an admin confirms the cash', async () => {
    const { id } = await place({ phone: 1 });
    await refused(409, 'CONFLICT', 'patch', `/orders/${id}/payment`, 'admin', { status: 'paid' });
    await moveTo(id, 'delivered');
    const order = await forCustomer(id);
    assert.deepEqual([order.status, order.paymentStatus], ['delivered', 'pending']);
    assert.equal((await ok('get', '/seller/orders/stats', 'gadget')).stats.paymentsReceived, 0);
    const review = { productId: products.phone, rating: 5 };
    await refused(403, 'NOT_PURCHASED', 'put', '/reviews', 'rahim', review);

    const paid = (await ok('patch', `/orders/${id}/payment`, 'admin', { status: 'paid' })).order;
    assert.equal(paid.paymentStatus, 'paid');
    assert.ok((await details(id)).paidAt);
    await ok('put', '/reviews', 'rahim', review);
    assert.equal((await ok('get', '/seller/orders/stats', 'gadget')).stats.paymentsReceived, 1000);
    await refused(409, 'CONFLICT', 'patch', `/orders/${id}/payment`, 'admin', { status: 'paid' });
    await refused(400, 'VALIDATION_ERROR', 'patch', `/orders/${id}/payment`, 'admin', { status: 'refunded' });
    await refused(403, 'FORBIDDEN', 'patch', `/orders/${id}/payment`, 'rahim', { status: 'paid' });
    assert.equal((await emails()).filter((e) => e.template === 'paymentConfirmation').length, 1);
  });
});

// ---------- Cancelling ----------

describe('cancelling', () => {
  it('needs a reason, puts the stock back and tells the customer', async () => {
    const { id } = await place({ phone: 3 });
    assert.equal(await stockOf('phone'), STOCK - 3);
    for (const body of [{}, { reason: '' }, { reason: 'changed_mind' }, { reason: 'other' }, { reason: 'unavailable', description: 'x'.repeat(501) }, { reason: 'unavailable', description: '<b>sorry</b>' }]) {
      await refused(400, 'VALIDATION_ERROR', 'post', `/seller/orders/${id}/cancel`, 'gadget', body);
    }
    assert.equal(await stockOf('phone'), STOCK - 3);
    const { order } = await cancel(id);
    assert.equal(order.status, 'cancelled');
    assert.deepEqual([order.cancellation.reason, order.cancellation.by], ['Product out of stock: The last one is damaged', 'seller']);
    assert.deepEqual(order.history.map((e: { status: string }) => e.status), ['pending', 'cancelled']);
    assert.equal(await stockOf('phone'), STOCK);
    assert.equal((await Product.findById(products.phone).lean())!.sold, 0);
    const seen = await forCustomer(id);
    assert.deepEqual([seen.status, seen.paymentStatus, seen.fulfillments[0].cancelReason], ['cancelled', 'pending', 'Product out of stock: The last one is damaged']);
  });

  it('is possible until the parcel is on its way', async () => {
    for (const status of ['confirmed', 'processing', 'packed']) {
      const { id } = await place();
      await moveTo(id, status);
      assert.equal((await details(id)).canCancel, true);
      await cancel(id);
    }
    for (const status of ['shipped', 'out_for_delivery', 'delivered']) {
      const { id } = await place();
      await moveTo(id, status);
      assert.equal((await details(id)).canCancel, false);
      await refused(409, 'CONFLICT', 'post', `/seller/orders/${id}/cancel`, 'gadget', { reason: 'unavailable' });
      assert.equal((await details(id)).status, status);
    }
    assert.equal(await stockOf('phone'), STOCK - 3);
  });

  it('several times at once puts the stock back once', async () => {
    const { id } = await place({ phone: 2 });
    const results = await Promise.all([
      ...[1, 2, 3].map(() => call('post', `/seller/orders/${id}/cancel`, 'gadget', { reason: 'out_of_stock' })),
      adminCancel(id),
    ]);
    assert.equal(results.filter((r) => r.status === 200).length, 1, JSON.stringify(results.map((r) => r.status)));
    assert.equal(await stockOf('phone'), STOCK);
  });

  it('the only part frees the coupon', async () => {
    await Coupon.create({ code: 'WELCOME-1', user: ids.rahim, category: 'welcome', type: 'percentage', value: 10, expiresAt: new Date(Date.now() + 1e8) });
    const { id } = await place({ phone: 1 }, 'rahim', { couponCode: 'WELCOME-1' });
    assert.equal((await Coupon.findOne({ code: 'WELCOME-1' }))!.usedCount, 1);
    await cancel(id);
    assert.equal((await Coupon.findOne({ code: 'WELCOME-1' }))!.usedCount, 0);
  });
});

// ---------- Several sellers ----------

describe('an order of several sellers', () => {
  it('each sees and changes only their own part', async () => {
    const placed = await place({ phone: 1, novel: 2, watch: 1 });
    assert.deepEqual(placed.fulfillments.map((f: { shopName: string; subtotal: number }) => [f.shopName, f.subtotal]), [['Gadget House', 1300], ['Book Corner', 1000]]);
    const mine = await details(placed.id);
    const theirs = await details(placed.id, 'books');
    assert.deepEqual(mine.items.map((i) => i.title), ['Galaxy Phone', 'Smart Watch']);
    assert.deepEqual(theirs.items.map((i) => i.title), ['Bengali Novel']);
    assert.deepEqual([mine.subtotal, theirs.subtotal], [1300, 1000]);
    for (const secret of ['Novel', 'Book Corner', ids.books, '2300']) assert.ok(!JSON.stringify(mine).includes(secret), secret);

    await move(placed.id, 'confirmed');
    assert.equal((await details(placed.id)).status, 'confirmed');
    assert.equal((await details(placed.id, 'books')).status, 'pending');
    assert.equal((await details(placed.id, 'books')).history.length, 1);
  });

  it('the order is as far as its slowest part', async () => {
    const { id } = await place({ phone: 1, novel: 1 });
    const status = async () => (await forCustomer(id)).status;
    await moveTo(id, 'delivered');
    assert.equal(await status(), 'placed');
    await moveTo(id, 'shipped', 'books');
    assert.equal(await status(), 'shipped');
    await move(id, 'delivered', 'books');
    const order = await forCustomer(id);
    assert.equal(order.status, 'delivered');
    assert.deepEqual(order.statusHistory.map((e: { status: string }) => e.status), ['placed', 'shipped', 'delivered']);
    assert.deepEqual(
      [['delivered', 'cancelled'], ['cancelled', 'cancelled'], ['shipped', 'pending', 'cancelled'], ['out_for_delivery', 'delivered']].map((s) => orderStatusOf(s as never)),
      ['delivered', 'cancelled', 'placed', 'shipped'],
    );
  });

  it('when one part is cancelled the rest goes on, and the customer pays only for that', async () => {
    const { id, total } = await place({ phone: 1, novel: 1 });
    assert.equal(total, 1500);
    await cancel(id, 'books');
    const order = await forCustomer(id);
    assert.deepEqual([order.status, order.total, order.cancelledAmount, order.itemsTotal], ['placed', 1000, 500, 1500]);
    assert.deepEqual([await stockOf('novel'), await stockOf('phone')], [STOCK, STOCK - 1]);
    const email = (await emails()).find((e) => e.key.includes(':cancellation:'))!;
    const { subject, text } = renderEmail('cancellation', email.data as never);
    assert.match(subject, /^Some Items in Your Order Have Been Cancelled – Order #SS-\S+$/);
    assert.match(text, /rest of your order comes to ৳1,000/);
    assert.ok(!text.includes('Galaxy Phone'));

    await moveTo(id, 'delivered');
    const paid = (await ok('patch', `/orders/${id}/payment`, 'admin', { status: 'paid' })).order;
    assert.deepEqual([paid.status, paid.total, paid.paymentStatus], ['delivered', 1000, 'paid']);
    // The cancelled part was never paid for.
    assert.equal((await details(id, 'books')).paymentStatus, 'pending');
    assert.equal((await ok('get', '/seller/orders/stats', 'books')).stats.paymentsReceived, 0);
    assert.deepEqual(await numbers('?payment=paid', 'books'), []);
    assert.equal((await numbers('?payment=unpaid', 'books')).length, 1);
    // …nor received, so it can't be reviewed.
    await refused(403, 'NOT_PURCHASED', 'put', '/reviews', 'rahim', { productId: products.novel, rating: 1 });
  });

  it('cancelling the last part that held it up delivers the order', async () => {
    const { id } = await place({ phone: 1, novel: 1 });
    await moveTo(id, 'delivered');
    await cancel(id, 'books');
    const order = await forCustomer(id);
    assert.deepEqual([order.status, order.total], ['delivered', 1000]);
    assert.deepEqual(order.statusHistory.map((e: { status: string }) => e.status), ['placed', 'shipped', 'delivered']);
  });

  it('a coupon is shared out, so cancelling a part gives back no more than was paid for it', async () => {
    await Coupon.create({ code: 'WELCOME-2', user: ids.rahim, category: 'welcome', type: 'percentage', value: 10, expiresAt: new Date(Date.now() + 1e8) });
    const { id, total } = await place({ phone: 1, novel: 1 }, 'rahim', { couponCode: 'WELCOME-2' });
    assert.equal(total, 1350);
    await cancel(id, 'books');
    assert.equal((await forCustomer(id)).total, 900);
    assert.equal((await Coupon.findOne({ code: 'WELCOME-2' }))!.usedCount, 1, 'still used by the rest');
    const parts = newFulfillments({ customer: ids.rahim, discount: 100, items: [1, 2, 3].map((n) => ({ product: new mongoose.Types.ObjectId(), seller: new mongoose.Types.ObjectId(), price: 10 * n + 23, quantity: 1 })) });
    assert.equal(parts.reduce((sum, p) => sum + p.discount, 0), 100);
  });

  it('two sellers finishing at the same moment both count', async () => {
    for (let i = 0; i < 5; i++) {
      const { id } = await place({ phone: 1, novel: 1 });
      await moveTo(id, 'shipped');
      await moveTo(id, 'shipped', 'books');
      await Promise.all([move(id, 'delivered'), move(id, 'delivered', 'books')]);
      assert.equal((await forCustomer(id)).status, 'delivered');
    }
  });

  it('the customer isn’t told who changed it, nor the seller’s notes', async () => {
    const { id } = await place();
    await move(id, 'confirmed', 'gadget', { note: 'Customer sounded unsure' });
    const order = JSON.stringify(await forCustomer(id));
    for (const secret of ['unsure', 'updatedBy', 'role']) assert.ok(!order.includes(secret), secret);
  });
});

// ---------- Admin ----------

describe('an admin', () => {
  it('still moves the whole order, and the sellers see it', async () => {
    const { id } = await place({ phone: 1, novel: 1, own: 1 });
    assert.equal((await forCustomer(id)).fulfillments.length, 3);
    await moveTo(id, 'packed');
    assert.equal((await admin(id, { status: 'shipped', shipment: { courier: 'RedX' } })).status, 200);
    const mine = await details(id);
    assert.deepEqual([mine.status, mine.shipment?.courier, mine.history.at(-1)!.by], ['shipped', 'RedX', 'admin']);
    const res = await admin(id, { status: 'delivered' });
    assert.deepEqual([res.body.order.status, res.body.order.paymentStatus], ['delivered', 'paid']);
    assert.equal((await details(id, 'books')).status, 'delivered');
    const about = (await emails()).filter((e) => !e.key.includes(':packed') && !e.key.includes(':processing') && !e.key.includes(':confirmed')).map((e) => e.template);
    assert.deepEqual(about, ['orderConfirmation', 'newOrder', 'newOrder', 'orderShipped', 'orderStatus', 'paymentConfirmation']);
  });

  it('can move one part, e.g. ShopSphere’s own products', async () => {
    const order = await place({ phone: 1, own: 1 });
    const own = order.fulfillments.find((f: { seller?: string }) => !f.seller).id;
    const res = await admin(order.id, { status: 'shipped', fulfillmentId: own });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.order.status, 'placed');
    assert.equal((await details(order.id)).status, 'pending');
    assert.equal((await admin(order.id, { status: 'shipped', fulfillmentId: own })).status, 409);
    assert.equal((await admin(order.id, { status: 'delivered', fulfillmentId: own })).body.order.paymentStatus, 'pending');
    assert.equal((await admin(order.id, { status: 'shipped', fulfillmentId: String(new mongoose.Types.ObjectId()) })).status, 404);
  });

  it('cancelling an order that partly arrived cancels only the rest', async () => {
    const { id } = await place({ phone: 1, novel: 1 });
    await moveTo(id, 'delivered');
    assert.equal((await admin(id, { status: 'cancelled' })).status, 400, 'cancelling has its own endpoint');
    const { order } = (await adminCancel(id)).body;
    assert.deepEqual([order.status, order.total, await stockOf('phone'), await stockOf('novel')], ['delivered', 1000, STOCK - 1, STOCK]);
    const last = (await emails()).filter((e) => e.template === 'cancellation');
    assert.deepEqual(last.map((e) => [e.to, e.data.status]).sort(), [['books@example.com', 'Cancelled'], ['rahim@example.com', 'Partially cancelled']]);
  });
});

// ---------- Emails ----------

it('the customer is emailed about every step, with the one before it', async () => {
  const order = await place();
  await moveTo(order.id, 'delivered');
  const jobs = (await emails()).filter((e) => e.template === 'packageUpdate');
  assert.deepEqual(jobs.map((j) => [j.data.previousStatus, j.data.status]), STEPS.map((s, i) => [['pending', ...STEPS][i], s]));
  assert.ok(jobs.every((j) => j.to === 'rahim@example.com'));
  const mail = renderEmail('packageUpdate', jobs[0].data as never);
  assert.equal(mail.subject, `Your Order Has Been Confirmed – Order #${order.orderNumber}`);
  for (const part of [order.orderNumber, 'Gadget House', 'Confirmed on', 'Galaxy Phone', 'Cash on delivery', 'House 12, Road 5']) assert.ok(mail.html.includes(part) && mail.text.includes(part), part);
  // The steps in between say where it came from.
  const step = renderEmail('packageUpdate', jobs[1].data as never);
  assert.equal(step.subject, `Order #${order.orderNumber} is being prepared`);
  for (const part of ['Confirmed → Processing', 'Updated']) assert.ok(step.html.includes(part) && step.text.includes(part), part);
});

it('each seller is emailed once about a new order, with their own items only', async () => {
  const requestId = crypto.randomUUID();
  const order = await place({ phone: 2, watch: 1, novel: 1, own: 1 }, 'rahim', { requestId, sellerNote: 'Ring <b>twice</b>' });
  await place({ phone: 2, watch: 1, novel: 1, own: 1 }, 'rahim', { requestId, sellerNote: 'Ring <b>twice</b>' });
  const jobs = (await emails()).filter((e) => e.template === 'newOrder');
  assert.deepEqual(jobs.map((j) => [j.to, j.data.subtotal]), [['gadget@example.com', 2300], ['books@example.com', 500]]);
  const mail = renderEmail('newOrder', jobs[0].data as never);
  assert.equal(mail.subject, `New order: #${order.orderNumber}`);
  for (const part of ['Galaxy Phone', 'Smart Watch', 'Rahim Ahmed', `/seller/orders/${order.id}`]) assert.ok(mail.html.includes(part) && mail.text.includes(part), part);
  for (const secret of ['Bengali Novel', 'ShopSphere Mug', 'rahim@example.com', '1712345678', 'House 12', '<b>twice']) assert.ok(!mail.html.includes(secret), secret);
});

// ---------- Finding orders ----------

describe('search, filters and sorting', () => {
  const DAY = 86_400_000;
  let a: { id: string; orderNumber: string };
  let b: typeof a;
  let c: typeof a;
  const backdate = (id: string, days: number) => Order.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { createdAt: new Date(Date.now() - days * DAY) } });

  beforeEach(async () => {
    a = await place({ phone: 1 }); // 1000, today, Rahim
    b = await place({ watch: 1, novel: 4 }, 'karim'); // 300 (+2000 of Book Corner), 3 days ago
    c = await place({ phone: 2 }, 'karim'); // 2000, 20 days ago
    await backdate(b.id, 3);
    await backdate(c.id, 20);
  });

  it('finds by order number, customer and product', async () => {
    for (const text of [a.orderNumber, `%23${a.orderNumber.toLowerCase()}`, a.id]) assert.deepEqual(await numbers(`?search=${text}`), [a.orderNumber], text);
    assert.deepEqual(await numbers('?search=karim'), [b.orderNumber, c.orderNumber]);
    assert.deepEqual(await numbers('?search=watch'), [b.orderNumber]);
    assert.deepEqual(await numbers('?search=novel'), [], 'another seller’s product in the same order');
    assert.deepEqual(await numbers('?search=.*'), [], 'not a pattern');
    assert.deepEqual(await numbers('?search=karim&status=delivered'), []);
  });

  it('filters by status, with the number of orders of each', async () => {
    await moveTo(a.id, 'shipped');
    await cancel(c.id);
    assert.deepEqual(await numbers('?status=shipped'), [a.orderNumber]);
    assert.deepEqual(await numbers('?status=cancelled'), [c.orderNumber]);
    assert.deepEqual(await numbers('?status=returned'), []);
    assert.deepEqual((await list('?status=shipped')).counts, { shipped: 1, pending: 1, cancelled: 1 });
    // Their own status counts, not that of the other seller.
    await moveTo(b.id, 'confirmed', 'books');
    assert.deepEqual(await numbers('?status=confirmed'), []);
    await refused(400, 'INVALID_QUERY', 'get', '/seller/orders?status=lost', 'gadget');
  });

  it('filters by payment', async () => {
    await moveTo(a.id, 'delivered');
    await ok('patch', `/orders/${a.id}/payment`, 'admin', { status: 'paid' });
    await cancel(c.id);
    await Order.updateOne({ _id: b.id }, { $set: { paymentStatus: 'failed' } });
    assert.deepEqual(await numbers('?payment=paid'), [a.orderNumber]);
    assert.deepEqual(await numbers('?payment=unpaid'), [b.orderNumber, c.orderNumber]);
    assert.deepEqual(await numbers('?payment=pending'), [], 'nothing more to come from a cancelled order');
    assert.deepEqual(await numbers('?payment=failed'), [b.orderNumber]);
    await Order.updateOne({ _id: b.id }, { $set: { paymentStatus: 'refunded' } });
    assert.deepEqual(await numbers('?payment=refunded'), [b.orderNumber]);
  });

  it('filters by date, in days of Bangladesh', async () => {
    const day = (ago: number) => new Date(Date.now() - ago * DAY).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
    assert.deepEqual(await numbers('?range=today'), [a.orderNumber]);
    assert.deepEqual(await numbers('?range=7d'), [a.orderNumber, b.orderNumber]);
    assert.deepEqual(await numbers('?range=30d'), [a.orderNumber, b.orderNumber, c.orderNumber]);
    assert.deepEqual(await numbers(`?range=custom&from=${day(20)}&to=${day(3)}`), [b.orderNumber, c.orderNumber]);
    assert.deepEqual(await numbers(`?range=custom&to=${day(4)}`), [c.orderNumber]);
    // 1:00 at night on 5 March in Dhaka is still 4 March in UTC.
    await Order.collection.updateOne({ _id: new mongoose.Types.ObjectId(a.id) }, { $set: { createdAt: new Date('2026-03-04T19:00:00Z') } });
    assert.deepEqual(await numbers('?range=custom&from=2026-03-05&to=2026-03-05'), [a.orderNumber]);
    assert.deepEqual(await numbers('?range=custom&from=2026-03-04&to=2026-03-04'), []);
    await refused(400, 'INVALID_QUERY', 'get', '/seller/orders?range=custom&from=2026-03-05&to=2026-03-01', 'gadget');
    await refused(400, 'INVALID_QUERY', 'get', '/seller/orders?range=custom&from=yesterday', 'gadget');
  });

  it('sorts by date and by the seller’s own amount, page by page', async () => {
    assert.deepEqual(await numbers('?sort=oldest'), [c.orderNumber, b.orderNumber, a.orderNumber]);
    assert.deepEqual(await numbers('?sort=value_high'), [c.orderNumber, a.orderNumber, b.orderNumber]);
    assert.deepEqual(await numbers('?sort=value_low'), [b.orderNumber, a.orderNumber, c.orderNumber]);
    const page = await list('?limit=2&page=2');
    assert.deepEqual([page.orders.length, page.total, page.page, page.pages], [1, 3, 2, 2]);
    assert.deepEqual((await list('?limit=2&page=9')).orders, []);
  });
});

// ---------- Statistics ----------

it('statistics count this seller’s own lines, and keep ordered and paid apart', async () => {
  const empty = (await ok('get', '/seller/orders/stats', 'gadget')).stats;
  assert.deepEqual(empty, { totalOrders: 0, byStatus: {}, itemsSold: 0, orderValue: 0, averageOrderValue: 0, paymentsReceived: 0, paymentsDue: 0 });

  const paid = await place({ phone: 1, watch: 1 });
  await moveTo(paid.id, 'delivered');
  await ok('patch', `/orders/${paid.id}/payment`, 'admin', { status: 'paid' });
  const mixed = await place({ watch: 2, novel: 5 });
  await moveTo(mixed.id, 'shipped');
  const cancelled = await place({ phone: 5 });
  await cancel(cancelled.id);
  await place({ novel: 1 });

  const { stats } = await ok('get', '/seller/orders/stats', 'gadget');
  assert.deepEqual(stats, {
    totalOrders: 3,
    byStatus: { delivered: 1, shipped: 1, cancelled: 1 },
    itemsSold: 4,
    orderValue: 1900,
    averageOrderValue: 950,
    paymentsReceived: 1300,
    paymentsDue: 600,
  });
  const overview = (await ok('get', '/seller/overview', 'gadget')).stats;
  assert.deepEqual([overview.orders, overview.pendingOrders, overview.unitsSold, overview.revenue], [3, 1, 4, 1300]);
  assert.equal((await ok('get', '/stores/gadget-house/stats', 'rahim')).stats.sales, 2);
});

// ---------- Orders from before ----------

it('older orders get their parts once, with their own history, and nothing else changes', async () => {
  const made = [];
  for (const status of ['placed', 'shipped', 'delivered', 'cancelled']) made.push({ status, ...(await place({ phone: 1, novel: 1 })), want: status });
  await settled();
  for (const { id, want } of made) {
    const at = new Date('2026-01-01T10:00:00Z');
    await Order.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(id as string) },
      {
        $set: { status: want, updatedAt: at, statusHistory: [{ status: 'placed', at }, ...(want === 'placed' ? [] : [{ status: want, at }])], ...(want === 'shipped' && { shipment: { courier: 'RedX' } }) },
        $unset: { fulfillments: 1, cancelledAmount: 1 },
      },
    );
  }
  const before = await Order.find().sort({ _id: 1 }).lean();
  assert.equal(await addMissingFulfillments(), 4);
  assert.equal(await addMissingFulfillments(), 0);
  const now = await Order.find().sort({ _id: 1 }).lean();
  assert.deepEqual(now.map(({ fulfillments: _, ...rest }) => rest), before.map(({ fulfillments: _, ...rest }) => rest));
  assert.deepEqual(now.map((o) => o.fulfillments.map((f) => [f.shopName, f.status, f.statusHistory.length])), [
    [['Gadget House', 'pending', 1], ['Book Corner', 'pending', 1]],
    [['Gadget House', 'shipped', 2], ['Book Corner', 'shipped', 2]],
    [['Gadget House', 'delivered', 2], ['Book Corner', 'delivered', 2]],
    [['Gadget House', 'cancelled', 2], ['Book Corner', 'cancelled', 2]],
  ]);
  const shipped = made[1].id as string;
  assert.equal((await details(shipped)).shipment?.courier, 'RedX');
  assert.equal((await move(shipped, 'delivered')).status, 'delivered');
  assert.equal((await forCustomer(shipped)).cancelledAmount, 0);
});
