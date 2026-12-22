// Cancelling orders: who may cancel what, stock that comes back exactly once, partial cancellations, refunds,
// requests, the history and the emails (docs/CANCELLATIONS.md).
//
//   npm test
//
// In-memory MongoDB, everything twice: as a replica set like Atlas, where a cancellation is one transaction,
// and as a single server without transactions.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import type { Cancellation, Order as OrderJson, SellerOrderDetails } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { MongoMemoryReplSet, MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: '100000',
  SELLER_ORDER_RATE_LIMIT: '100000',
  ORDER_CANCEL_RATE_LIMIT: '100000',
  STORE_STATS_CACHE_SECONDS: '0',
});
for (const name of ['EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'CLIENT_URL', 'JWT_SECRET']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: Coupon } = await import('../src/models/Coupon.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { default: InventoryTransaction } = await import('../src/models/InventoryTransaction.ts');
const { default: Order } = await import('../src/models/Order.ts');
const { default: Product } = await import('../src/models/Product.js');
const { default: User } = await import('../src/models/User.js');
const { finishRestocks } = await import('../src/services/inventory.ts');
const { renderEmail } = await import('../src/views/emails/index.ts');

type Who = 'rahim' | 'karim' | 'gadget' | 'books' | 'admin';
type Name = 'phone' | 'watch' | 'novel' | 'mug';
const ids = {} as Record<Who, string>;
const tokens = {} as Record<Who, string>;
const addresses = {} as Record<Who, string>;
const products = {} as Record<Name, string>;
const STOCK = 20;

const PEOPLE: Record<Who, { name: string; role: string; shop?: string }> = {
  rahim: { name: 'Rahim Ahmed', role: 'customer' },
  karim: { name: 'Karim Uddin', role: 'customer' },
  gadget: { name: 'Gazi Seller', role: 'seller', shop: 'Gadget House' },
  books: { name: 'Bina Seller', role: 'seller', shop: 'Book Corner' },
  admin: { name: 'Admin User', role: 'admin' },
};

const setUp = async () => {
  await Promise.all([User.init(), Order.init(), Product.init(), EmailJob.init(), Coupon.init(), InventoryTransaction.init()]);
  for (const [who, { name, role, shop }] of Object.entries(PEOPLE) as [Who, (typeof PEOPLE)[Who]][]) {
    const email = `${who}@example.com`;
    const user = await User.create({
      name,
      email,
      password: 'Secret123',
      role,
      isEmailVerified: true,
      addresses: [{ fullName: name, phone: '+8801712345678', street: 'House 12, Road 5', city: 'Dhaka', state: 'Dhaka', postalCode: '1212', country: 'Bangladesh', isDefault: true }],
      ...(shop && { seller: { shopName: shop, slug: shop.toLowerCase().replace(' ', '-'), status: 'approved', businessType: 'individual', appliedAt: new Date() } }),
    });
    ids[who] = String(user._id);
    addresses[who] = String((user.addresses as unknown as { _id: unknown }[])[0]._id);
    const res = await request(app).post('/api/v1/auth/login').send({ email, password: 'Secret123' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[who] = res.body.data.accessToken;
  }
};

/** Waits until the emails of the last changes are queued. */
const settled = async () => {
  for (let i = 0; i < 300 && (await Order.exists({ 'pendingEmails.0': { $exists: true } })); i++) await new Promise((r) => setTimeout(r, 10));
};

const freshShop = async () => {
  await settled();
  await Promise.all([Order, Product, EmailJob, Coupon, InventoryTransaction].map((m) => (m as typeof Order).deleteMany({})));
  const make = async (name: Name, title: string, price: number, seller?: Who) => {
    const p = await Product.create({ title, brand: 'Generic', category: 'phones', price, stock: STOCK, image: 'https://example.com/p.jpg', ...(seller && { seller: ids[seller] }) });
    products[name] = String(p._id);
  };
  await make('phone', 'Galaxy Phone', 1000, 'gadget');
  await make('watch', 'Smart Watch', 300, 'gadget');
  await make('novel', 'Bengali Novel', 500, 'books');
  await make('mug', 'ShopSphere Mug', 200);
};

// ---------- Calls ----------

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
const refused = async (status: number, code: string, method: Method, url: string, who?: Who, body?: object) => {
  const res = await call(method, url, who, body);
  assert.deepEqual([res.status, res.body.code], [status, code], `${method} ${url}: ${JSON.stringify(res.body)}`);
  return res.body;
};

type Cart = Partial<Record<Name, number>>;
const lines = (cart: Cart) => Object.entries(cart).map(([name, quantity]) => ({ productId: products[name as Name], quantity }));
const place = async (cart: Cart = { phone: 1 }, extra: object = {}, who: Who = 'rahim'): Promise<OrderJson> =>
  (await ok('post', '/orders', who, { items: lines(cart), addressId: addresses[who], paymentMethod: 'cod', ...extra })).order;
const STEPS = ['confirmed', 'processing', 'packed', 'shipped', 'out_for_delivery', 'delivered'];
const moveTo = async (id: string, status: string, who: Who = 'gadget') => {
  for (const step of STEPS.slice(0, STEPS.indexOf(status) + 1)) await ok('patch', `/seller/orders/${id}/status`, who, { status: step });
};
const REASON = { rahim: 'changed_mind', karim: 'changed_mind', gadget: 'out_of_stock', books: 'out_of_stock', admin: 'customer_request' };
const PATH = (who: Who, id: string) => `${who === 'admin' ? '/admin' : who === 'gadget' || who === 'books' ? '/seller' : ''}/orders/${id}/cancel`;
const tryCancel = (who: Who, id: string, cart?: Cart, extra: object = {}) =>
  call('post', PATH(who, id), who, { reason: REASON[who], ...(cart && { items: lines(cart) }), ...extra });
const cancel = async (who: Who, id: string, cart?: Cart, extra: object = {}) => {
  const res = await tryCancel(who, id, cart, extra);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.order;
};
const orderOf = async (id: string, who: Who = 'rahim'): Promise<OrderJson> => (await ok('get', `/orders/${id}`, who)).order;
const sellerOrder = async (id: string, who: Who = 'gadget'): Promise<SellerOrderDetails> => (await ok('get', `/seller/orders/${id}`, who)).order;
const stocks = async (...names: Name[]) => Promise.all(names.map(async (n) => (await Product.findById(products[n]).lean())!.stock));
const soldOf = async (name: Name) => (await Product.findById(products[name]).lean())!.sold;
const statuses = (o: OrderJson) => o.fulfillments.map((f) => f.status);
const deliverAndPay = async (id: string, ...sellers: Who[]) => {
  for (const s of sellers) await moveTo(id, 'delivered', s);
  await ok('patch', `/orders/${id}/payment`, 'admin', { status: 'paid' });
};
const restored = () => InventoryTransaction.find({ type: 'STOCK_RESTORED' }).sort({ at: 1, _id: 1 }).lean();
interface Job {
  key: string;
  to: string;
  template: string;
  data: Record<string, unknown>;
}
const emails = async () => {
  await settled();
  return ((await EmailJob.find({ template: 'cancellation' }).sort({ createdAt: 1 }).lean()) as unknown as Job[]).map((e) => ({ ...e, ...renderEmail('cancellation', e.data as never) }));
};
const requestId = () => crypto.randomUUID();

const suite = (transactions: boolean) => {
  let mongod: MongoMemoryReplSet | MongoMemoryServer;
  before(async () => {
    mongod = transactions ? await MongoMemoryReplSet.create({ replSet: { count: 1 } }) : await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    await setUp();
  });
  after(async () => {
    await settled();
    await mongoose.disconnect();
    await mongod.stop();
  });
  beforeEach(freshShop);

  describe('customers', () => {
    it('cancel their own pending or confirmed order', async () => {
      const placed = await place({ phone: 3, novel: 1 });
      assert.deepEqual(placed.fulfillments.map((f) => f.customerCancel), ['cancel', 'cancel']);
      await moveTo(placed.id, 'confirmed');
      const order = await cancel('rahim', placed.id, undefined, { description: 'I need  it later' });
      assert.deepEqual([order.status, order.partiallyCancelled, order.total, statuses(order)], ['cancelled', false, placed.total, ['cancelled', 'cancelled']]);
      assert.deepEqual(order.items.map((i: { cancelledQuantity: number }) => i.cancelledQuantity), [3, 1]);
      const [c] = order.cancellations as Cancellation[];
      assert.deepEqual([order.cancellations.length, c.by, c.type, c.reason, c.description, c.refund], [1, 'customer', 'order', 'changed_mind', 'I need it later', null]);
      assert.deepEqual(c.items.map((i) => [i.title, i.quantity, i.previousStatus]), [['Galaxy Phone', 3, 'confirmed'], ['Bengali Novel', 1, 'pending']]);
      assert.ok(c.stockRestoredAt);
      assert.deepEqual(await stocks('phone', 'novel'), [STOCK, STOCK]);
      assert.equal(await soldOf('phone'), 0);
      assert.deepEqual((await ok('get', `/orders/${order.id}/cancellation-history`, 'rahim')).cancellations, order.cancellations);
    });

    it('can’t touch someone else’s order, nor use the seller’s or the admin’s way', async () => {
      const { id, fulfillments } = await place({ phone: 1 });
      await refused(404, 'NOT_FOUND', 'post', `/orders/${id}/cancel`, 'karim', { reason: 'changed_mind' });
      await refused(404, 'NOT_FOUND', 'get', `/orders/${id}/cancellation-history`, 'karim');
      await refused(404, 'NOT_FOUND', 'post', `/orders/${id}/cancellation-requests`, 'karim', { fulfillmentId: fulfillments[0].id, reason: 'changed_mind' });
      await refused(401, 'NO_TOKEN', 'post', `/orders/${id}/cancel`, undefined, { reason: 'changed_mind' });
      for (const who of ['rahim', 'gadget'] as const) {
        await refused(403, 'FORBIDDEN', 'post', `/admin/orders/${id}/cancel`, who, { reason: 'fraud' });
        await refused(403, 'FORBIDDEN', 'get', '/admin/cancellations', who);
        await refused(403, 'FORBIDDEN', 'get', '/admin/inventory/transactions', who);
      }
      await refused(403, 'FORBIDDEN', 'post', `/seller/orders/${id}/cancel`, 'rahim', { reason: 'out_of_stock' });
      // A seller or an admin isn't the buyer either.
      await refused(404, 'NOT_FOUND', 'post', `/orders/${id}/cancel`, 'gadget', { reason: 'changed_mind' });
      await refused(404, 'NOT_FOUND', 'post', `/orders/${id}/cancel`, 'admin', { reason: 'changed_mind' });
      assert.deepEqual([(await orderOf(id)).status, await stocks('phone')], ['placed', [STOCK - 1]]);
    });

    it('can’t cancel what is being prepared, shipped or delivered', async () => {
      for (const status of ['processing', 'packed', 'shipped', 'out_for_delivery', 'delivered']) {
        const { id } = await place();
        await moveTo(id, status);
        const asks = status === 'processing' || status === 'packed';
        assert.equal((await orderOf(id)).fulfillments[0].customerCancel, asks ? 'request' : 'none');
        const { message } = await refused(409, 'CONFLICT', 'post', `/orders/${id}/cancel`, 'rahim', { reason: 'changed_mind' });
        if (asks) assert.match(message, /ask the seller/);
      }
      assert.equal((await restored()).length, 0);
    });

    it('can cancel the part that nobody started on, and only that', async () => {
      const { id } = await place({ phone: 1, novel: 2 });
      await moveTo(id, 'processing');
      await refused(409, 'CONFLICT', 'post', `/orders/${id}/cancel`, 'rahim', { reason: 'changed_mind' });
      const order = await cancel('rahim', id, { novel: 2 });
      assert.deepEqual([order.status, order.partiallyCancelled, statuses(order), order.total], ['placed', true, ['processing', 'cancelled'], 1000]);
    });
  });

  it('see everything that was cancelled in their own orders, newest first', async () => {
    const a = await place({ phone: 2 });
    const b = await place({ novel: 1 });
    const other = await place({ watch: 1 }, {}, 'karim');
    await cancel('rahim', a.id, { phone: 1 }, { reason: 'payment_issue' });
    await cancel('books', b.id);
    await cancel('karim', other.id);
    const mine = await ok('get', '/orders/my-cancellations', 'rahim');
    assert.deepEqual(
      mine.cancellations.map((c: Cancellation & { order: { id: string } }) => [c.order.id, c.by, c.type, c.reason, c.orderStatus, Boolean(c.stockRestoredAt)]),
      [
        [b.id, 'seller', 'order', 'out_of_stock', { from: 'placed', to: 'cancelled' }, true],
        [a.id, 'customer', 'items', 'payment_issue', { from: 'placed', to: 'placed' }, true],
      ],
    );
    // Never whose account it was.
    assert.ok(!JSON.stringify(mine).includes(ids.books) && !JSON.stringify(mine).includes('Bina'));
    const second = await ok('get', '/orders/my-cancellations?limit=1&page=2', 'rahim');
    assert.deepEqual([second.total, second.pages, second.cancellations[0].order.id], [2, 2, a.id]);
    assert.deepEqual((await ok('get', '/orders/my-cancellations', 'admin')).cancellations, []);
    assert.equal((await call('get', '/orders/my-cancellations')).status, 401);
    // Sellers don't hear how the rest of the order is doing.
    assert.ok(!('orderStatus' in (await sellerOrder(b.id, 'books')).cancellations[0]));
  });

  it('a request needs a known reason, a clean description and real quantities', async () => {
    const { id } = await place({ phone: 2 });
    const phone = (quantity: unknown) => ({ reason: 'changed_mind', items: [{ productId: products.phone, quantity }] });
    const bad = [
      {},
      { reason: 'out_of_stock' },
      { reason: 'fraud' },
      { reason: 'other' },
      { reason: 'other', description: '  ' },
      { reason: 'changed_mind', description: '<script>alert(1)</script>' },
      { reason: 'changed_mind', description: 'x'.repeat(501) },
      { reason: 'changed_mind', items: [] },
      { reason: 'changed_mind', items: [{ productId: 'nope', quantity: 1 }] },
      { reason: 'changed_mind', items: [{ productId: products.phone, quantity: 1 }, { productId: products.phone, quantity: 1 }] },
      ...[0, -1, 1.5, 11, 'many', { $gt: 0 }].map(phone),
      { reason: 'changed_mind', override: true },
      { reason: 'changed_mind', refund: { status: 'refunded' } },
      { reason: 'changed_mind', stock: 100 },
      { reason: 'changed_mind', requestId: 'short' },
    ];
    for (const body of bad) await refused(400, 'VALIDATION_ERROR', 'post', `/orders/${id}/cancel`, 'rahim', body);
    await refused(409, 'CONFLICT', 'post', `/orders/${id}/cancel`, 'rahim', phone(3));
    await refused(404, 'NOT_FOUND', 'post', `/orders/${id}/cancel`, 'rahim', { reason: 'changed_mind', items: lines({ novel: 1 }) });
    await refused(404, 'NOT_FOUND', 'post', '/orders/not-an-id/cancel', 'rahim', { reason: 'changed_mind' });
    assert.deepEqual([(await orderOf(id)).cancellations, await stocks('phone')], [[], [STOCK - 2]]);
    await cancel('rahim', id, undefined, { reason: 'other', description: 'Moving to another city' });
    assert.equal((await orderOf(id)).fulfillments[0].cancelReason, 'Moving to another city');
  });

  describe('sellers', () => {
    it('cancel only their own items, and the others go on', async () => {
      const { id } = await place({ phone: 2, watch: 1, novel: 1 });
      await refused(404, 'NOT_FOUND', 'post', `/seller/orders/${id}/cancel`, 'gadget', { reason: 'out_of_stock', items: lines({ novel: 1 }) });
      const mine = await cancel('gadget', id, { phone: 2 }, { description: 'Damaged' });
      assert.deepEqual([mine.status, mine.subtotal, mine.canCancel], ['pending', 300, true]);
      assert.deepEqual(mine.items.map((i: { cancelledQuantity: number }) => i.cancelledQuantity), [2, 0]);
      assert.deepEqual(await stocks('phone', 'watch', 'novel'), [STOCK, STOCK - 1, STOCK - 1]);
      const order = await orderOf(id);
      // Delivery was free when the order was placed and stays so.
      assert.deepEqual([order.status, order.partiallyCancelled, order.total, order.cancelledAmount], ['placed', true, 800, 2000]);
      assert.deepEqual([(await sellerOrder(id, 'books')).status, (await sellerOrder(id, 'books')).cancellations], ['pending', []]);
      await cancel('gadget', id);
      assert.deepEqual(statuses(await orderOf(id)), ['cancelled', 'pending']);
      await refused(409, 'CONFLICT', 'post', `/seller/orders/${id}/cancel`, 'gadget', { reason: 'out_of_stock' });
    });

    it('can’t cancel once it is shipped, and see nothing of other sellers or refunds', async () => {
      const { id } = await place({ phone: 1, novel: 1 });
      await moveTo(id, 'shipped');
      await refused(409, 'CONFLICT', 'post', `/seller/orders/${id}/cancel`, 'gadget', { reason: 'out_of_stock' });
      await cancel('admin', id, undefined, { override: true, description: 'Address was fake' });
      const mine = await sellerOrder(id);
      assert.deepEqual([mine.cancellations.length, mine.cancellations[0].amount, mine.cancellations[0].items.length], [1, 1000, 1]);
      assert.doesNotMatch(JSON.stringify(mine), /Bengali Novel|"type"|"reference"/);
    });

    it('have a list of their own stock movements', async () => {
      const { id, orderNumber } = await place({ phone: 2, novel: 1 });
      await cancel('rahim', id);
      const rows = async (query = '', who: Who = 'gadget') => (await ok('get', `/seller/inventory/transactions${query}`, who)).transactions;
      assert.deepEqual(
        (await rows()).map((t: Record<string, unknown>) => [t.type, t.reason, t.title, t.quantity, t.previousStock, t.newStock, t.orderNumber]),
        [
          ['STOCK_RESTORED', 'ORDER_CANCELLED', 'Galaxy Phone', 2, STOCK - 2, STOCK, orderNumber],
          ['STOCK_DEDUCTED', 'ORDER_PLACED', 'Galaxy Phone', 2, STOCK, STOCK - 2, orderNumber],
        ],
      );
      assert.deepEqual([(await rows('?type=STOCK_RESTORED')).length, (await rows('?search=novel')).length, (await rows('', 'books')).length], [1, 0, 2]);
      assert.equal((await ok('get', '/admin/inventory/transactions', 'admin')).total, 4);
    });
  });

  describe('admins', () => {
    it('cancel any order, or single items', async () => {
      const { id } = await place({ phone: 2, mug: 1 });
      await moveTo(id, 'packed');
      let order = await cancel('admin', id, { phone: 1 });
      assert.deepEqual([order.status, order.partiallyCancelled, statuses(order)], ['placed', true, ['packed', 'pending']]);
      assert.equal(order.user.name, 'Rahim Ahmed');
      order = await cancel('admin', id, undefined, { reason: 'fraud' });
      assert.deepEqual([order.status, order.cancellations.map((c: Cancellation) => [c.by, c.type, c.override])], ['cancelled', [['admin', 'items', false], ['admin', 'order', false]]]);
      assert.deepEqual(await stocks('phone', 'mug'), [STOCK, STOCK]);
    });

    it('go beyond the rules only on purpose and with an explanation', async () => {
      const { id } = await place({ phone: 1, novel: 1 });
      await moveTo(id, 'delivered');
      await moveTo(id, 'shipped', 'books');
      await refused(409, 'CONFLICT', 'post', `/admin/orders/${id}/cancel`, 'admin', { reason: 'fraud' });
      await refused(400, 'VALIDATION_ERROR', 'post', `/admin/orders/${id}/cancel`, 'admin', { reason: 'fraud', override: true });
      let order = await cancel('admin', id, undefined, { override: true, description: 'The courier lost it' });
      assert.deepEqual([order.status, statuses(order), order.cancellations[0].override], ['delivered', ['delivered', 'cancelled'], true]);
      // What was delivered only when it is named.
      await refused(409, 'CONFLICT', 'post', `/admin/orders/${id}/cancel`, 'admin', { reason: 'fraud', override: true, description: 'Everything' });
      order = await cancel('admin', id, { phone: 1 }, { override: true, description: 'It came back' });
      assert.deepEqual([order.status, await stocks('phone', 'novel')], ['cancelled', [STOCK, STOCK]]);
      await refused(409, 'CONFLICT', 'post', `/admin/orders/${id}/cancel`, 'admin', { reason: 'fraud', override: true, description: 'Once more' });
      assert.deepEqual(await stocks('phone', 'novel'), [STOCK, STOCK]);
    });

    it('find all cancellations', async () => {
      const a = await place({ phone: 1 });
      const b = await place({ novel: 1 }, {}, 'karim');
      await cancel('rahim', a.id);
      await cancel('books', b.id);
      const get = (query = '') => ok('get', `/admin/cancellations${query}`, 'admin');
      const all = await get();
      assert.deepEqual(all.cancellations.map((c: Record<string, unknown>) => [c.customerName, c.byName, c.by, c.shops]), [
        ['Karim Uddin', 'Bina Seller', 'seller', ['Book Corner']],
        ['Rahim Ahmed', 'Rahim Ahmed', 'customer', ['Gadget House']],
      ]);
      const totals = [];
      for (const q of ['?by=seller', '?refund=any', '?search=galaxy', `?search=${encodeURIComponent(`#${b.orderNumber}`)}`]) totals.push((await get(q)).total);
      assert.deepEqual(totals, [1, 0, 1, 1]);
      assert.deepEqual([(await get('?limit=1')).pages, (await get('?limit=1&page=2')).cancellations[0].order.id], [2, a.id]);
      await refused(400, 'INVALID_QUERY', 'get', '/admin/cancellations?by=nobody', 'admin');
      await refused(403, 'FORBIDDEN', 'get', '/admin/cancellations', 'gadget');
    });

    it('filter by day, kind, customer and shop', async () => {
      const a = await place({ phone: 2 });
      const b = await place({ novel: 1, mug: 1 }, {}, 'karim');
      await cancel('rahim', a.id, { phone: 1 });
      await cancel('rahim', a.id);
      await cancel('karim', b.id);
      const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });
      // The first one was three days ago.
      await Order.collection.updateOne({ _id: new mongoose.Types.ObjectId(a.id) }, { $set: { 'cancellations.0.at': new Date(Date.now() - 3 * 86_400_000) } });
      const total = async (query: string) => (await ok('get', `/admin/cancellations?${query}`, 'admin')).total;
      const found = [];
      for (const q of [`from=${day(0)}`, `to=${day(-1)}`, `from=${day(-3)}&to=${day(-3)}`, 'type=items', 'type=order', 'search=karim', 'search=rahim@example.com', 'search=Book%20Corner', 'search=.*']) {
        found.push(await total(q));
      }
      assert.deepEqual(found, [2, 1, 1, 1, 2, 1, 2, 1, 0]);
      await refused(400, 'INVALID_QUERY', 'get', `/admin/cancellations?from=${day(0)}&to=${day(-1)}`, 'admin');
      await refused(400, 'INVALID_QUERY', 'get', '/admin/cancellations?from=yesterday', 'admin');
    });

    it('cancel what couldn’t be delivered without going beyond the rules, and it comes back in stock once', async () => {
      const order = await place({ phone: 2 });
      await moveTo(order.id, 'out_for_delivery');
      const failed = { status: 'delivery_failed', note: 'Nobody at home' };
      await refused(400, 'VALIDATION_ERROR', 'patch', `/seller/orders/${order.id}/status`, 'gadget', { status: 'delivery_failed' });
      await ok('patch', `/seller/orders/${order.id}/status`, 'gadget', failed);
      let now = await orderOf(order.id);
      assert.deepEqual([now.status, statuses(now), now.fulfillments[0].customerCancel], ['shipped', ['delivery_failed'], 'none']);
      assert.ok(!JSON.stringify(now).includes('Nobody at home'));
      // Recording it puts nothing back yet, and neither the customer nor the seller can cancel it.
      assert.deepEqual(await stocks('phone'), [STOCK - 2]);
      for (const who of ['rahim', 'gadget'] as const) assert.equal((await tryCancel(who, order.id)).status, 409);
      assert.equal((await sellerOrder(order.id)).canCancel, false);
      // Another try fails too: the customer hears of both.
      await ok('patch', `/seller/orders/${order.id}/status`, 'gadget', { status: 'out_for_delivery' });
      await ok('patch', `/seller/orders/${order.id}/status`, 'gadget', failed);
      await settled();
      const told = (await EmailJob.find({ template: 'packageUpdate', 'data.status': 'delivery_failed' }).lean()) as unknown as Job[];
      assert.equal(told.length, 2);
      const mail = renderEmail('packageUpdate', told[0].data as never);
      assert.match(mail.subject, /couldn’t be delivered/);
      assert.ok(!mail.html.includes('Nobody at home'));

      await cancel('admin', order.id, undefined, { reason: 'delivery_issue' });
      await tryCancel('admin', order.id, undefined, { reason: 'delivery_issue' });
      now = await orderOf(order.id);
      assert.deepEqual([now.status, now.cancellations.length, now.cancellations[0].override, now.cancellations[0].refund], ['cancelled', 1, false, null]);
      assert.deepEqual(await stocks('phone'), [STOCK]);
    });

    it('record a failed delivery themselves, for one package and with a reason', async () => {
      const order = await place({ phone: 1, mug: 1 });
      const url = `/orders/${order.id}/status`;
      const mug = order.fulfillments.find((f) => !f.seller)!.id;
      const part = { fulfillmentId: mug };
      await refused(409, 'CONFLICT', 'patch', url, 'admin', { ...part, status: 'delivery_failed', note: 'Not sent yet' });
      await ok('patch', url, 'admin', { ...part, status: 'shipped' });
      await refused(400, 'VALIDATION_ERROR', 'patch', url, 'admin', { status: 'delivery_failed', note: 'Which one?' });
      await refused(400, 'VALIDATION_ERROR', 'patch', url, 'admin', { ...part, status: 'delivery_failed' });
      await refused(403, 'FORBIDDEN', 'patch', url, 'rahim', { ...part, status: 'delivery_failed', note: 'Let me' });
      await ok('patch', url, 'admin', { ...part, status: 'delivery_failed', note: 'Wrong address' });
      // Sending the rest doesn't move it along.
      await ok('patch', url, 'admin', { status: 'shipped' });
      const { order: delivered } = await ok('patch', url, 'admin', { status: 'delivered' });
      assert.deepEqual([delivered.status, statuses(delivered), delivered.paymentStatus], ['shipped', ['delivered', 'delivery_failed'], 'pending']);
      await refused(409, 'CONFLICT', 'patch', url, 'admin', { status: 'delivered' });
      await ok('patch', url, 'admin', { ...part, status: 'shipped' });
      assert.deepEqual(statuses(await orderOf(order.id)), ['delivered', 'shipped']);
    });
  });

  describe('stock', () => {
    it('comes back exactly once, however often and by whoever it is cancelled at the same time', async () => {
      for (let round = 0; round < 4; round++) {
        const { id } = await place({ phone: 3, novel: 2 });
        const all = await Promise.all([tryCancel('rahim', id), tryCancel('rahim', id), tryCancel('gadget', id), tryCancel('books', id), tryCancel('admin', id), tryCancel('gadget', id, { phone: 2 })]);
        assert.ok(all.every((r) => r.status === 200 || r.status === 409), JSON.stringify(all.map((r) => [r.status, r.body.message])));
        const order = await orderOf(id);
        assert.equal(order.status, 'cancelled');
        const sum = (title: string) => order.cancellations.flatMap((c) => c.items).filter((i) => i.title === title).reduce((n, i) => n + i.quantity, 0);
        assert.deepEqual([sum('Galaxy Phone'), sum('Bengali Novel')], [3, 2]);
        assert.deepEqual(await stocks('phone', 'novel'), [STOCK, STOCK]);
        assert.equal(await soldOf('phone'), 0);
      }
      await finishRestocks();
      assert.deepEqual(await stocks('phone', 'novel'), [STOCK, STOCK]);
    });

    it('the same request again changes nothing and gives the same answer', async () => {
      const { id } = await place({ phone: 5 });
      const extra = { requestId: requestId() };
      const all = await Promise.all([1, 2, 3].map(() => tryCancel('rahim', id, { phone: 2 }, extra)));
      assert.deepEqual(all.map((r) => r.status), [200, 200, 200], JSON.stringify(all.map((r) => r.body.message)));
      await cancel('rahim', id, { phone: 2 }, extra);
      assert.deepEqual([(await orderOf(id)).items[0].cancelledQuantity, await stocks('phone')], [2, [STOCK - 3]]);
      // A new one is a new cancellation. The old one still answers after the order is cancelled altogether.
      await cancel('rahim', id, { phone: 3 }, { requestId: requestId() });
      await cancel('rahim', id, { phone: 2 }, extra);
      assert.deepEqual([(await orderOf(id)).cancellations.length, await stocks('phone')], [2, [STOCK]]);
    });

    it('only what is left can be cancelled', async () => {
      const { id } = await place({ phone: 5 });
      let order = await cancel('rahim', id, { phone: 2 });
      assert.deepEqual([order.items[0].quantity, order.items[0].cancelledQuantity, order.total, order.fulfillments[0].subtotal], [5, 2, 3000, 3000]);
      const { message } = await refused(409, 'CONFLICT', 'post', `/orders/${id}/cancel`, 'rahim', { reason: 'changed_mind', items: lines({ phone: 4 }) });
      assert.match(message, /Only 3/);
      order = await cancel('rahim', id);
      assert.deepEqual([order.status, order.cancellations.at(-1).items[0].quantity, order.fulfillments[0].subtotal], ['cancelled', 3, 5000]);
      assert.deepEqual((await restored()).map((t) => [t.quantity, t.previousStock, t.newStock]), [[2, 15, 17], [3, 17, 20]]);
    });

    it('is kept right while others are buying', async () => {
      const orders = await Promise.all([1, 2, 3].map(() => place({ phone: 2 })));
      await Promise.all([...orders.map((o) => cancel('rahim', o.id)), ...[1, 2, 3].map(() => place({ phone: 1 }, {}, 'karim'))]);
      assert.deepEqual([await stocks('phone'), await soldOf('phone')], [[STOCK - 3], 3]);
    });

    it('a deleted product doesn’t stand in the way', async () => {
      const { id } = await place({ phone: 1, novel: 1 });
      await Product.deleteOne({ _id: products.phone });
      assert.equal((await cancel('rahim', id)).status, 'cancelled');
      assert.deepEqual([await stocks('novel'), (await restored()).map((t) => t.title)], [[STOCK], ['Bengali Novel']]);
    });

    it(transactions ? 'a failure halfway undoes everything' : 'a failure halfway is finished later, once', async () => {
      const { id } = await place({ phone: 2, novel: 1 });
      const failing = mock.method(InventoryTransaction, 'updateOne', () => {
        throw new Error('the database went away');
      });
      const log = mock.method(console, 'error', () => {});
      const res = await tryCancel('rahim', id);
      failing.mock.restore();
      log.mock.restore();
      const order = await orderOf(id);
      if (transactions) {
        assert.equal(res.status, 500);
        assert.deepEqual([order.status, order.cancellations, await stocks('phone', 'novel')], ['placed', [], [STOCK - 2, STOCK - 1]]);
        await cancel('rahim', id);
      } else {
        assert.deepEqual([res.status, order.status, order.cancellations[0].stockRestoredAt], [200, 'cancelled', null]);
        await Promise.all([finishRestocks(), finishRestocks()]);
        await finishRestocks();
      }
      assert.deepEqual(await stocks('phone', 'novel'), [STOCK, STOCK]);
      assert.equal((await restored()).length, 2);
      assert.ok((await orderOf(id)).cancellations[0].stockRestoredAt);
    });
  });

  describe('moving on afterwards', () => {
    it('what is cancelled can’t be shipped, and a race has one winner', async () => {
      const { id } = await place();
      await cancel('rahim', id);
      await refused(409, 'CONFLICT', 'patch', `/seller/orders/${id}/status`, 'gadget', { status: 'confirmed' });
      await refused(409, 'CONFLICT', 'patch', `/orders/${id}/status`, 'admin', { status: 'shipped' });
      for (let i = 0; i < 5; i++) {
        const other = await place();
        await moveTo(other.id, 'confirmed');
        const [c, m] = await Promise.all([tryCancel('rahim', other.id), call('patch', `/seller/orders/${other.id}/status`, 'gadget', { status: 'processing' })]);
        assert.deepEqual([c.status, m.status].sort(), [200, 409]);
        assert.equal((await orderOf(other.id)).fulfillments[0].status, c.status === 200 ? 'cancelled' : 'processing');
      }
    });

    it('an order with some items cancelled is delivered and paid as usual', async () => {
      const { id } = await place({ phone: 2, novel: 1 });
      await cancel('rahim', id, { phone: 1 });
      await cancel('books', id);
      await deliverAndPay(id, 'gadget');
      const order = await orderOf(id);
      assert.deepEqual([order.status, order.paymentStatus, order.total, order.refundAmount, order.partiallyCancelled], ['delivered', 'paid', 1000, 0, true]);
      const { stats } = await ok('get', '/seller/orders/stats', 'gadget');
      assert.deepEqual([stats.itemsSold, stats.orderValue, stats.paymentsReceived], [1, 1000, 1000]);
      assert.equal((await ok('get', '/stores/gadget-house/stats', 'karim')).stats.sales, 1);
    });
  });

  describe('money', () => {
    it('cash that was never paid needs no refund', async () => {
      const { id } = await place({ watch: 1 });
      const order = await cancel('rahim', id);
      assert.deepEqual([order.paymentStatus, order.cancellations[0].refund, order.refundAmount], ['pending', null, 0]);
      await refused(409, 'CONFLICT', 'patch', `/admin/orders/${id}/cancellations/${order.cancellations[0].id}/refund`, 'admin', { status: 'refunded' });
    });

    it('a coupon is shared out, and free again when nothing is left', async () => {
      await Coupon.create({ code: 'WELCOME-1', user: ids.rahim, category: 'welcome', type: 'percentage', value: 10, expiresAt: new Date(Date.now() + 1e8) });
      const { id, total } = await place({ phone: 3 }, { couponCode: 'WELCOME-1' });
      assert.equal(total, 2700);
      assert.equal((await cancel('rahim', id, { phone: 1 })).total, 1800);
      assert.equal((await Coupon.findOne({ code: 'WELCOME-1' }))!.usedCount, 1);
      await cancel('rahim', id);
      assert.equal((await Coupon.findOne({ code: 'WELCOME-1' }))!.usedCount, 0);
    });

    it('paid items wait for a refund that only an admin can record', async () => {
      const { id } = await place({ watch: 2, mug: 1 });
      await cancel('rahim', id, { watch: 1 });
      await moveTo(id, 'delivered');
      for (const status of ['shipped', 'delivered']) await ok('patch', `/orders/${id}/status`, 'admin', { status });
      const paid = await orderOf(id);
      assert.deepEqual([paid.paymentStatus, paid.total], ['paid', 560]);
      const revenue = async () => (await ok('get', '/admin/dashboard/stats', 'admin')).summary.totalSales.value;
      assert.equal(await revenue(), 560);

      let order = await cancel('admin', id, { mug: 1 }, { override: true, description: 'It came back' });
      const [, first] = order.cancellations as Cancellation[];
      assert.deepEqual([order.paymentStatus, first.refund?.status, first.refund?.amount, order.refundAmount, order.total], ['paid', 'pending', 200, 200, 560]);
      assert.equal(await revenue(), 360);
      assert.equal((await ok('get', '/admin/cancellations?refund=pending', 'admin')).openRefunds, 1);

      order = await cancel('admin', id, { watch: 1 }, { override: true, description: 'That too' });
      const last = order.cancellations.at(-1) as Cancellation;
      assert.deepEqual([order.status, order.paymentStatus, last.refund?.amount, order.refundAmount], ['cancelled', 'paid', 360, 560], 'the delivery too');
      assert.equal(await revenue(), 0);

      const refund = (c: Cancellation, body: object, who: Who = 'admin') => call('patch', `/admin/orders/${id}/cancellations/${c.id}/refund`, who, body);
      for (const who of ['rahim', 'gadget'] as const) assert.equal((await refund(first, { status: 'refunded' }, who)).status, 403);
      for (const body of [{}, { status: 'pending' }, { status: 'refunded', amount: 1 }]) assert.equal((await refund(first, body)).status, 400);
      assert.equal((await refund(first, { status: 'failed' })).status, 200);
      assert.equal((await refund(first, { status: 'processing' })).status, 200);
      const done = await refund(first, { status: 'refunded', reference: 'BKASH-1' });
      assert.deepEqual([done.body.order.paymentStatus, done.body.order.cancellations[1].refund.reference], ['paid', 'BKASH-1'], 'the other one isn’t sent yet');
      assert.equal((await refund(first, { status: 'failed' })).status, 409);
      assert.equal((await refund(last, { status: 'refunded' })).body.order.paymentStatus, 'refunded');
      assert.deepEqual((await emails()).filter((e) => e.data.event === 'refunded').map((e) => e.to), ['rahim@example.com', 'rahim@example.com']);
      assert.deepEqual(await stocks('watch', 'mug'), [STOCK, STOCK]);
    });
  });

  describe('asking for it', () => {
    const asked = async () => {
      const order = await place({ phone: 2, novel: 1 });
      await moveTo(order.id, 'processing');
      const part = order.fulfillments[0].id;
      await ok('post', `/orders/${order.id}/cancellation-requests`, 'rahim', { fulfillmentId: part, reason: 'wrong_product', description: 'Meant the blue one' });
      return { id: order.id, part };
    };
    const answer = (id: string, body: object, who: Who = 'gadget') => call('post', `/seller/orders/${id}/cancellation-request`, who, body);

    it('is for what is being prepared, once', async () => {
      const { id, fulfillments } = await place({ phone: 1 });
      const ask = { fulfillmentId: fulfillments[0].id, reason: 'changed_mind' };
      await refused(409, 'CONFLICT', 'post', `/orders/${id}/cancellation-requests`, 'rahim', ask);
      await moveTo(id, 'packed');
      const both = await Promise.all([1, 2].map(() => call('post', `/orders/${id}/cancellation-requests`, 'rahim', ask)));
      assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
      assert.deepEqual([(await orderOf(id)).fulfillments[0].customerCancel, (await sellerOrder(id)).cancelRequested], ['none', true]);
      const job = (await emails()).find((e) => e.data.event === 'asked')!;
      assert.equal(job.to, 'gadget@example.com');
      assert.match(job.text, /accept or decline/);
    });

    it('holds the part until the seller answers; yes cancels it', async () => {
      const { id } = await asked();
      await refused(409, 'CONFLICT', 'patch', `/seller/orders/${id}/status`, 'gadget', { status: 'packed' });
      await refused(409, 'CONFLICT', 'patch', `/orders/${id}/status`, 'admin', { status: 'shipped' });
      assert.deepEqual((await sellerOrder(id)).nextStatuses, []);
      assert.equal((await answer(id, { decision: 'accept' }, 'books')).status, 409, 'not their part');
      assert.equal((await ok('get', '/admin/cancellation-requests', 'admin')).requests[0].shopName, 'Gadget House');
      const both = await Promise.all([answer(id, { decision: 'accept' }), answer(id, { decision: 'accept' })]);
      assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
      const order = await orderOf(id);
      assert.deepEqual(
        [statuses(order), order.fulfillments[0].cancelRequest?.status, order.cancellations[0].requested, order.cancellations[0].description],
        [['cancelled', 'pending'], 'accepted', true, 'Meant the blue one'],
      );
      assert.deepEqual(await stocks('phone', 'novel'), [STOCK, STOCK - 1]);
      assert.deepEqual((await emails()).filter((e) => e.data.event === 'cancelled').map((e) => e.to), ['rahim@example.com']);
    });

    it('no needs an answer, and the order goes on', async () => {
      const { id, part } = await asked();
      assert.equal((await answer(id, { decision: 'decline' })).status, 400);
      assert.equal((await answer(id, { decision: 'decline', answer: 'Already packed' })).status, 200);
      assert.equal((await answer(id, { decision: 'accept' })).status, 409);
      const { fulfillments } = await orderOf(id);
      assert.deepEqual([fulfillments[0].cancelRequest?.status, fulfillments[0].cancelRequest?.answer, fulfillments[0].customerCancel], ['declined', 'Already packed', 'none']);
      await refused(409, 'CONFLICT', 'post', `/orders/${id}/cancellation-requests`, 'rahim', { fulfillmentId: part, reason: 'changed_mind' });
      await ok('patch', `/seller/orders/${id}/status`, 'gadget', { status: 'packed' });
      assert.match((await emails()).find((e) => e.data.event === 'declined')!.text, /Already packed/);
      assert.deepEqual(await stocks('phone'), [STOCK - 2]);
    });

    it('an admin can answer too, and cancelling answers it', async () => {
      const first = await asked();
      await ok('post', `/admin/orders/${first.id}/cancellation-request`, 'admin', { fulfillmentId: first.part, decision: 'accept' });
      const second = await asked();
      await cancel('gadget', second.id);
      assert.equal((await orderOf(second.id)).fulfillments[0].cancelRequest?.status, 'accepted');
      assert.equal((await ok('get', '/admin/cancellation-requests', 'admin')).total, 0);
      assert.equal((await ok('get', '/admin/cancellation-requests?status=all', 'admin')).total, 2);
    });
  });

  describe('emails', () => {
    const who = async () => (await emails()).map((e) => e.to.split('@')[0]).sort();

    it('a customer cancels: the sellers hear of their own items, the customer gets a confirmation', async () => {
      const { id, orderNumber } = await place({ phone: 1, novel: 2, mug: 1 });
      await cancel('rahim', id);
      const sent = await emails();
      assert.deepEqual(await who(), ['books', 'gadget', 'rahim']);
      const toBooks = sent.find((e) => e.to.startsWith('books'))!;
      for (const text of [orderNumber, 'Cancelled by: The customer', 'Changed my mind', 'Bengali Novel (৳500 x 2)']) assert.ok(toBooks.text.includes(text), text);
      assert.doesNotMatch(toBooks.text, /Galaxy Phone|Refund/);
      const toRahim = sent.find((e) => e.to.startsWith('rahim'))!;
      assert.match(toRahim.text, /As you asked[\s\S]*Refund: Not needed[\s\S]*Galaxy Phone[\s\S]*Bengali Novel[\s\S]*Mug/);
    });

    it('a seller cancels: the customer; an admin cancels: the customer and the sellers', async () => {
      const first = await place({ phone: 1, novel: 1 });
      await cancel('gadget', first.id, undefined, { description: 'Broken in our store' });
      assert.deepEqual(await who(), ['rahim']);
      assert.match((await emails())[0].text, /been cancelled by Gadget House[\s\S]*Partially cancelled[\s\S]*Product out of stock: Broken in our store/);
      await cancel('admin', first.id);
      assert.deepEqual(await who(), ['books', 'rahim', 'rahim']);
    });
  });
};

describe('with transactions, as on Atlas', () => suite(true));
describe('without transactions', () => suite(false));
