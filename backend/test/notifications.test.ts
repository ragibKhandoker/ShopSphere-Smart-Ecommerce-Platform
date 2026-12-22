// Notifications: what creates one and for whom, that nothing comes twice, reading, filters, search, sorting,
// deleting, and that nobody reaches somebody else's (docs/NOTIFICATIONS.md).
//
//   npm test
//
// In-memory MongoDB.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import type { Notification as NotificationJson, Order as OrderJson } from '@shopsphere/shared';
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
  NOTIFICATION_WRITE_RATE_LIMIT: '100000',
  MESSAGE_SEND_RATE_LIMIT: '100000',
  MESSAGE_WRITE_RATE_LIMIT: '100000',
});
for (const name of ['EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'CLIENT_URL', 'JWT_SECRET']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { default: NotificationPreference } = await import('../src/models/NotificationPreference.ts');
const { default: Notification, NOTIFICATION_TYPES } = await import('../src/models/Notification.ts');
const { default: Order } = await import('../src/models/Order.ts');
const { default: Product } = await import('../src/models/Product.js');
const { default: Review } = await import('../src/models/Review.ts');
const { default: StoreFollow } = await import('../src/models/StoreFollow.ts');
const { default: User } = await import('../src/models/User.js');
const { default: AdminMessage } = await import('../src/models/AdminMessage.ts');
const { default: MessageDelivery } = await import('../src/models/MessageDelivery.ts');
const { processDueMessages } = await import('../src/services/adminMessages.ts');
const { notify, notifyMany } = await import('../src/services/notifications.ts');
const { queueOrderEmails } = await import('../src/services/orderNotifications.ts');
const { welcomeNewMember } = await import('../src/services/welcome.ts');

type Who = 'rahim' | 'karim' | 'gadget' | 'books' | 'admin';
type Name = 'phone' | 'watch' | 'novel' | 'mug';
const ids = {} as Record<Who, string>;
const tokens = {} as Record<Who, string>;
const addresses = {} as Record<Who, string>;
const products = {} as Record<Name, string>;
const PASSWORD = 'Secret123';

const PEOPLE: Record<Who, { name: string; role: string; shop?: string }> = {
  rahim: { name: 'Rahim Ahmed', role: 'customer' },
  karim: { name: 'Karim Uddin', role: 'customer' },
  gadget: { name: 'Gazi Seller', role: 'seller', shop: 'Gadget House' },
  books: { name: 'Bina Seller', role: 'seller', shop: 'Book Corner' },
  admin: { name: 'Admin User', role: 'admin' },
};
const MODELS = [User, Order, Product, EmailJob, Review, StoreFollow, AdminMessage, MessageDelivery, NotificationPreference] as unknown as mongoose.Model<unknown>[];

const signIn = async (who: Who) => {
  const res = await request(app).post('/api/v1/auth/login').send({ email: `${who}@example.com`, password: PASSWORD });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  tokens[who] = res.body.data.accessToken;
};
const wait = () => new Promise((r) => setTimeout(r, 10));
/** Until the events of the last changes are handled, and what runs beside them. */
const settled = async () => {
  for (let i = 0; i < 300 && (await Order.exists({ 'pendingEmails.0': { $exists: true } })); i++) await wait();
  for (let i = 0; i < 5; i++) await wait();
};

let mongod: MongoMemoryServer;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([...MODELS, Notification].map((m) => m.init()));
});
after(async () => {
  await settled();
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await settled();
  await Promise.all(MODELS.map((m) => m.deleteMany({})));
  for (const [who, { name, role, shop }] of Object.entries(PEOPLE) as [Who, (typeof PEOPLE)[Who]][]) {
    const user = await User.create({
      name,
      email: `${who}@example.com`,
      password: PASSWORD,
      role,
      phone: '+8801712345678',
      isEmailVerified: true,
      addresses: [{ fullName: name, phone: '+8801712345678', street: 'House 12, Road 5', city: 'Dhaka', state: 'Dhaka', postalCode: '1212', country: 'Bangladesh', isDefault: true }],
      ...(shop && { seller: { shopName: shop, slug: shop.toLowerCase().replace(' ', '-'), status: 'approved', businessType: 'individual', appliedAt: new Date() } }),
    });
    ids[who] = String(user._id);
    addresses[who] = String((user.addresses as unknown as { _id: unknown }[])[0]._id);
    await signIn(who);
  }
  // Each sign-in above was from a new device.
  for (let i = 0; i < 300 && (await EmailJob.countDocuments({ key: /^new_device:/ })) < 5; i++) await wait();
  await Notification.deleteMany({});
  const make = async (name: Name, title: string, price: number, seller?: Who) => {
    const p = await Product.create({ title, brand: 'Generic', category: 'phones', price, stock: 20, image: 'https://example.com/p.jpg', ...(seller && { seller: ids[seller] }) });
    products[name] = String(p._id);
  };
  await make('phone', 'Galaxy Phone', 1000, 'gadget');
  await make('watch', 'Smart Watch', 300, 'gadget');
  await make('novel', 'Bengali Novel', 500, 'books');
  await make('mug', 'ShopSphere Mug', 200);
});

// ---------- Calls ----------

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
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
const place = async (cart: Partial<Record<Name, number>> = { phone: 1 }, who: Who = 'rahim', extra: object = {}): Promise<OrderJson> => {
  const items = Object.entries(cart).map(([name, quantity]) => ({ productId: products[name as Name], quantity }));
  const { order } = await ok('post', '/orders', who, { items, addressId: addresses[who], paymentMethod: 'cod', ...extra });
  await settled();
  return order;
};
const STEPS = ['confirmed', 'processing', 'packed', 'shipped', 'out_for_delivery', 'delivered'];
const moveTo = async (id: string, status: string, who: Who = 'gadget') => {
  for (const step of STEPS.slice(0, STEPS.indexOf(status) + 1)) await ok('patch', `/seller/orders/${id}/status`, who, { status: step });
  await settled();
};
const list = async (who: Who, query = ''): Promise<{ notifications: NotificationJson[]; total: number; page: number; pages: number }> =>
  ok('get', `/notifications${query ? `?${query}` : ''}`, who);
/** Oldest first. */
const types = async (who: Who) => (await list(who, 'sort=oldest&limit=50')).notifications.map((n) => n.type);
const unread = async (who: Who): Promise<number> => (await ok('get', '/notifications/unread-count', who)).unread;

// ---------- What creates one ----------

describe('orders', () => {
  it('a new order tells the customer, and each seller about their own items', async () => {
    const order = await place({ phone: 2, novel: 1, mug: 1 });
    const [mine] = (await list('rahim')).notifications;
    assert.deepEqual(
      [mine.type, mine.category, mine.title, mine.isRead, mine.readAt, mine.link, mine.gone],
      ['order_placed', 'orders', 'Order placed successfully', false, null, `/my-orders/${order.id}`, false],
    );
    assert.match(mine.message, /placed successfully\. The total is ৳[\d,]+\. We’ll let you know when it’s confirmed\./);
    assert.deepEqual(mine.details, { status: 'placed' });
    assert.deepEqual(mine.order, { id: order.id, orderNumber: order.orderNumber });
    assert.match(mine.message, new RegExp(`#${order.orderNumber}`));

    const [gadget] = (await list('gadget')).notifications;
    assert.deepEqual([gadget.type, gadget.link], ['new_order', `/seller/orders/${order.id}`]);
    assert.match(gadget.message, /Galaxy Phone × 2, ৳2,000/);
    assert.doesNotMatch(gadget.message, /Novel|Rahim|Dhaka/, 'no other seller, no customer');
    const [books] = (await list('books')).notifications;
    assert.match(books.message, /Bengali Novel, ৳500/);
    assert.doesNotMatch(books.message, /Phone/);
    assert.equal((await list('karim')).total, 0, 'nobody else');
    const [admin] = (await list('admin')).notifications;
    assert.deepEqual([admin.type, admin.title, admin.link, admin.order], ['new_order', 'New order received', `/admin/orders?order=${order.id}`, mine.order]);
    assert.match(admin.message, new RegExp(`#${order.orderNumber} has been placed by a customer in Dhaka: .+, ৳[\\d,]+, cash on delivery\\.`));
    assert.doesNotMatch(admin.message, /Rahim|House 12|017/, 'no name, address or phone');
    // The link opens that order; the admin sees who placed it, the customer only their own id.
    const own = (await ok('get', `/orders/${order.id}`, 'rahim')).order;
    const seen = (await ok('get', `/orders/${order.id}`, 'admin')).order;
    assert.equal(typeof own.user, 'string');
    assert.deepEqual(Object.keys(seen.user).sort(), ['email', 'id', 'name']);
    assert.equal(seen.user.id, own.user);
  });

  it('an order that fails tells nobody', async () => {
    const res = await call('post', '/orders', 'rahim', { items: [{ productId: products.phone, quantity: 50 }], addressId: addresses.rahim, paymentMethod: 'cod' });
    assert.ok(res.status >= 400);
    await settled();
    assert.equal(await Notification.countDocuments(), 0);
  });

  it('each step of the seller tells the customer, and only them', async () => {
    const order = await place({ phone: 1, novel: 1 });
    await Notification.deleteMany({});
    await moveTo(order.id, 'delivered');
    assert.deepEqual(await types('rahim'), ['order_confirmed', 'order_processing', 'order_packed', 'order_shipped', 'order_out_for_delivery', 'order_delivered']);
    const { notifications } = await list('rahim');
    assert.equal(notifications[0].message, `Your order #${order.orderNumber} has been delivered successfully. Thank you for shopping with us! From Gadget House: Galaxy Phone.`);
    assert.deepEqual(notifications[0].details, { status: 'delivered', previousStatus: 'out_for_delivery' });
    assert.deepEqual(
      notifications.slice(1, 3).map((n) => n.title),
      ['Your order is out for delivery', 'Your order has been shipped!'],
    );
    assert.deepEqual([(await list('gadget')).total, (await list('books')).total, (await list('karim')).total], [0, 0, 0]);
  });

  it('a step that is refused tells nobody', async () => {
    const order = await place();
    await Notification.deleteMany({});
    assert.ok((await call('patch', `/seller/orders/${order.id}/status`, 'gadget', { status: 'delivered' })).status >= 400);
    assert.ok((await call('patch', `/seller/orders/${order.id}/status`, 'books', { status: 'confirmed' })).status >= 400);
    await settled();
    assert.equal(await Notification.countDocuments(), 0);
  });

  it('the payment tells the customer and the sellers', async () => {
    const order = await place({ phone: 1, novel: 1 });
    await moveTo(order.id, 'delivered');
    await moveTo(order.id, 'delivered', 'books');
    await Notification.deleteMany({});
    await ok('patch', `/orders/${order.id}/payment`, 'admin', { status: 'paid' });
    await settled();
    const [mine] = (await list('rahim', 'category=payments')).notifications;
    assert.deepEqual([mine.type, mine.title], ['payment_received', 'Payment successful']);
    for (const seller of ['gadget', 'books'] as const) {
      const [n] = (await list(seller, 'category=payments')).notifications;
      assert.deepEqual([n.type, n.link], ['payment_received', `/seller/orders/${order.id}`]);
    }
    const [admin] = (await list('admin', 'category=payments')).notifications;
    assert.deepEqual([admin.type, admin.title, admin.link], ['payment_received', 'Payment confirmed', `/admin/orders?order=${order.id}`]);
  });

  it('shipping tells the tracking number and the courier', async () => {
    const order = await place();
    await moveTo(order.id, 'packed');
    await Notification.deleteMany({});
    await ok('patch', `/seller/orders/${order.id}/status`, 'gadget', { status: 'shipped', shipment: { courier: 'Pathao', trackingNumber: 'PTH-77881' } });
    await settled();
    const [n] = (await list('rahim')).notifications;
    assert.equal(n.type, 'order_shipped');
    assert.match(n.message, /has been shipped and is on its way\. From Gadget House: Galaxy Phone\. Tracking number: PTH-77881 \(Pathao\)\.$/);
    assert.deepEqual(n.details, { status: 'shipped', previousStatus: 'packed', courier: 'Pathao', trackingNumber: 'PTH-77881' });
  });

  it('a failed delivery tells the customer and the admins, with the note', async () => {
    const order = await place();
    await moveTo(order.id, 'out_for_delivery');
    await Notification.deleteMany({});
    await ok('patch', `/seller/orders/${order.id}/status`, 'gadget', { status: 'delivery_failed', note: 'Nobody at home' });
    await settled();
    assert.deepEqual(await types('rahim'), ['order_delivery_failed']);
    const [admin] = (await list('admin')).notifications;
    assert.deepEqual([admin.type, admin.link, admin.details], ['order_delivery_failed', `/admin/orders?order=${order.id}`, { status: 'delivery_failed', reason: 'Nobody at home' }]);
    assert.match(admin.message, /from Gadget House failed\. Note: Nobody at home/);
  });

  it('a cancellation request: the customer’s copy, the seller and the admins; then approved', async () => {
    const order = await place();
    await moveTo(order.id, 'processing');
    await Notification.deleteMany({});
    const part = order.fulfillments[0].id;
    await ok('post', `/orders/${order.id}/cancellation-requests`, 'rahim', { fulfillmentId: part, reason: 'wrong_product', description: 'Meant the blue one' });
    await settled();
    const [copy] = (await list('rahim')).notifications;
    assert.deepEqual([copy.type, copy.title, copy.link], ['cancel_requested', 'Cancellation request sent', `/my-orders/${order.id}`]);
    assert.match(copy.message, /to Gadget House\. You’ll be notified when they answer\./);
    assert.deepEqual(await types('gadget'), ['cancel_requested']);
    const [admin] = (await list('admin')).notifications;
    assert.deepEqual([admin.type, admin.link], ['cancel_requested', '/admin/cancellations?tab=requests']);
    assert.match(admin.message, /Gadget House will answer, or you can\. Reason: Wrong product ordered: Meant the blue one/);

    await Notification.deleteMany({});
    await ok('post', `/seller/orders/${order.id}/cancellation-request`, 'gadget', { decision: 'accept' });
    await settled();
    const [approved] = (await list('rahim')).notifications;
    assert.deepEqual([approved.type, approved.category, approved.title], ['cancel_approved', 'orders', 'Cancellation approved']);
    assert.match(approved.message, new RegExp(`Your request to cancel Galaxy Phone in order #${order.orderNumber} was approved\\.`));
    assert.equal(await Notification.countDocuments({ user: ids.admin }), 0, 'answered requests don’t bother admins');
  });

  it('a declined request tells the customer why', async () => {
    const order = await place();
    await moveTo(order.id, 'packed');
    await ok('post', `/orders/${order.id}/cancellation-requests`, 'rahim', { fulfillmentId: order.fulfillments[0].id, reason: 'changed_mind' });
    await settled();
    await Notification.deleteMany({});
    await ok('post', `/seller/orders/${order.id}/cancellation-request`, 'gadget', { decision: 'decline', answer: 'It is already with the courier' });
    await settled();
    const [n] = (await list('rahim')).notifications;
    assert.deepEqual([n.type, n.title, n.details], ['cancel_declined', 'Cancellation request declined', { reason: 'It is already with the courier' }]);
    assert.match(n.message, /was declined\. Reason: It is already with the courier$/);
  });

  it('admin notifications reach active admins only', async () => {
    const second = await User.create({ name: 'Second Admin', email: 'admin2@example.com', password: PASSWORD, role: 'admin' });
    const off = await User.create({ name: 'Old Admin', email: 'admin3@example.com', password: PASSWORD, role: 'admin', isActive: false });
    const order = await place();
    for (const id of [ids.admin, String(second._id)]) assert.equal(await Notification.countDocuments({ user: id, type: 'new_order' }), 1);
    assert.equal(await Notification.countDocuments({ user: off._id }), 0);
    // Customers and sellers never get the admin's copy, and can't open it.
    assert.equal(await Notification.countDocuments({ key: `order:${order.id}:placed:admin`, user: { $in: [ids.rahim, ids.karim, ids.gadget] } }), 0);
    const [adminCopy] = (await list('admin')).notifications;
    for (const who of ['rahim', 'gadget'] as const) assert.equal((await call('patch', `/notifications/${adminCopy.id}/read`, who)).status, 404);
  });

  it('a notification that can’t be saved leaves the order as it is, and comes later', async () => {
    const create = mock.method(Notification, 'create', async () => {
      throw new Error('database unavailable');
    });
    const insertMany = mock.method(Notification, 'insertMany', async () => {
      throw new Error('database unavailable');
    });
    let order;
    try {
      order = await place();
    } finally {
      create.mock.restore();
      insertMany.mock.restore();
    }
    const saved = (await Order.findById(order.id).select('+pendingEmails').lean()) as unknown as { status: string; pendingEmails: string[] };
    assert.deepEqual([saved.status, saved.pendingEmails], ['placed', ['placed']], 'the order is saved; the event waits');
    assert.equal(await Notification.countDocuments(), 0);
    await queueOrderEmails(order.id);
    assert.deepEqual([(await list('rahim')).total, (await list('gadget')).total, (await list('admin')).total], [1, 1, 1]);
    assert.deepEqual((await Order.findById(order.id).select('+pendingEmails').lean())?.pendingEmails, []);
  });

  it('a cancellation tells those who didn’t do it, and the customer', async () => {
    const first = await place({ phone: 1, novel: 1 });
    await Notification.deleteMany({});
    await ok('post', `/orders/${first.id}/cancel`, 'rahim', { reason: 'changed_mind' });
    await settled();
    assert.deepEqual([await types('rahim'), await types('gadget'), await types('books')], [['order_cancelled'], ['order_cancelled'], ['order_cancelled']]);
    const [theirs] = (await list('books')).notifications;
    assert.match(theirs.message, /cancelled by the customer: Bengali Novel\. Reason: /);

    const second = await place({ phone: 1 });
    await Notification.deleteMany({});
    await ok('post', `/seller/orders/${second.id}/cancel`, 'gadget', { reason: 'out_of_stock' });
    await settled();
    assert.match((await list('rahim')).notifications[0].message, /cancelled by Gadget House/);
    assert.equal((await list('gadget')).total, 0, 'they did it themselves');
  });

  it('the same event is told once, however often it is reported', async () => {
    const order = await place();
    for (let round = 0; round < 2; round++) {
      await Order.updateOne({ _id: order.id }, { $set: { pendingEmails: ['placed'] } });
      await Promise.all([queueOrderEmails(order.id), queueOrderEmails(order.id), queueOrderEmails(order.id)]);
    }
    assert.deepEqual([(await list('rahim')).total, (await list('gadget')).total, (await list('admin')).total], [1, 1, 1]);

    // Also not after it was deleted.
    await ok('delete', '/notifications/clear-all', 'rahim');
    await Order.updateOne({ _id: order.id }, { $set: { pendingEmails: ['placed'] } });
    await queueOrderEmails(order.id);
    assert.equal((await list('rahim')).total, 0);
  });

  it('the same request sent twice places one order, and tells once', async () => {
    const requestId = crypto.randomUUID();
    await Promise.all([place({ phone: 1 }, 'rahim', { requestId }), place({ phone: 1 }, 'rahim', { requestId })]);
    assert.deepEqual([(await list('rahim')).total, (await list('gadget')).total, (await list('admin')).total], [1, 1, 1]);
  });

  it('the same status sent twice is told once', async () => {
    const order = await place();
    await ok('patch', `/seller/orders/${order.id}/status`, 'gadget', { status: 'confirmed' });
    assert.ok((await call('patch', `/seller/orders/${order.id}/status`, 'gadget', { status: 'confirmed' })).status >= 400);
    await settled();
    assert.equal((await types('rahim')).filter((t) => t === 'order_confirmed').length, 1);
  });
});

describe('products, the shop and the account', () => {
  it('low stock and sold out: once, when an order crosses the limit', async () => {
    await Product.updateOne({ _id: products.phone }, { stock: 8, lowStockThreshold: 5 });
    const stock = async () => (await list('gadget', 'category=products&sort=oldest')).notifications.map((n) => [n.type, n.link]);
    const page = `/seller/products/${products.phone}/edit`;
    await place({ phone: 2 }); // 6
    assert.deepEqual(await stock(), []);
    await place({ phone: 2 }); // 4
    await place({ phone: 1 }); // 3
    assert.deepEqual(await stock(), [['low_stock', page]]);
    await place({ phone: 3 }); // 0
    assert.deepEqual(await stock(), [['low_stock', page], ['out_of_stock', page]]);
    assert.equal((await list('rahim', 'category=products')).total, 0);
  });

  it('a review and a follower tell the seller once', async () => {
    const order = await place();
    await moveTo(order.id, 'delivered');
    await ok('patch', `/orders/${order.id}/payment`, 'admin', { status: 'paid' });
    await settled();
    await Notification.deleteMany({});
    const review = (rating: number) => ok('put', '/reviews', 'rahim', { productId: products.phone, rating, comment: 'Very good' });
    await review(5);
    await review(4);
    await ok('delete', `/reviews/${products.phone}`, 'rahim');
    await review(5);
    for (const method of ['post', 'post', 'delete', 'post'] as const) await ok(method, '/stores/gadget-house/follow', 'rahim');
    const { notifications } = await list('gadget', 'category=marketplace&sort=oldest');
    assert.deepEqual(
      notifications.map((n) => [n.type, n.title, n.message, n.link]),
      [
        ['new_review', 'New 5-star review', '“Galaxy Phone”: Very good', '/store/gadget-house?tab=reviews'],
        ['new_follower', 'New follower', 'A customer started following your shop.', '/store/gadget-house'],
      ],
    );
    assert.deepEqual([(await list('rahim')).total, (await list('books')).total], [0, 0]);
  });

  it('the decision about a shop tells its seller', async () => {
    const decide = (body: object) => ok('patch', `/admin/sellers/${ids.gadget}/status`, 'admin', body);
    await decide({ status: 'approved' }); // it was already
    await decide({ status: 'rejected', reason: 'Trade licence is missing' });
    await decide({ status: 'approved' });
    assert.deepEqual(await types('gadget'), ['shop_rejected', 'shop_approved']);
    assert.match((await list('gadget', 'sort=oldest')).notifications[0].message, /Trade licence is missing/);
    assert.equal((await list('books')).total, 0);
  });

  it('what an admin does to a product tells its seller; their own changes do not', async () => {
    const edit = (who: Who, body: object) => ok('put', `/products/${products.phone}`, who, body);
    await edit('gadget', { price: 900 });
    assert.equal((await list('gadget')).total, 0);
    await edit('admin', { status: 'archived' });
    await edit('admin', { status: 'archived' }); // nothing changed
    await edit('admin', { status: 'active' });
    await edit('admin', { title: 'Galaxy Phone 2' });
    await ok('delete', `/products/${products.phone}`, 'admin');
    assert.deepEqual(await types('gadget'), ['product_off_sale', 'product_on_sale', 'product_updated', 'product_deleted']);
    // The product is gone, so the first three lead nowhere any more.
    const { notifications } = await list('gadget', 'sort=oldest');
    assert.deepEqual(
      notifications.map((n) => [n.gone, n.link]),
      [[true, null], [true, null], [true, null], [false, '/seller/products']],
    );
  });

  it('the account: profile, password, welcome', async () => {
    const profile = { name: 'Rahim Khan', email: 'rahim@example.com', phone: '+8801712345678' };
    await ok('put', '/users/profile', 'rahim', profile);
    await ok('put', '/users/profile', 'rahim', profile); // nothing changed
    await ok('put', '/users/change-password', 'rahim', { currentPassword: PASSWORD, newPassword: 'Better1234', confirmPassword: 'Better1234' });
    const found = (await Notification.find({ user: ids.rahim }).sort({ createdAt: 1 }).lean()).map((n) => [n.type, n.title, n.link]);
    assert.deepEqual(found, [
      ['profile_updated', 'Profile updated', '/account/profile'],
      ['security_alert', 'Password changed', '/account/security'],
    ]);

    const user = (await User.findById(ids.karim))!;
    await welcomeNewMember(user);
    await welcomeNewMember(user);
    const { notifications } = await list('karim');
    assert.deepEqual(notifications.map((n) => [n.type, n.category, n.link]), [['welcome', 'marketplace', '/account?tour=start']]);
  });

  it('a new device is told, without its IP address', async () => {
    await request(app)
      .post('/api/v1/auth/login')
      .set('User-Agent', 'Mozilla/5.0 (Windows NT 10.0) Chrome/126.0 Safari/537.36')
      .send({ email: 'rahim@example.com', password: PASSWORD });
    for (let i = 0; i < 300 && !(await unread('rahim')); i++) await wait();
    const [n] = (await list('rahim')).notifications;
    assert.equal(n.message, 'Your account was used in Chrome on Windows. Not you? Change your password.');
  });
});

// ---------- The inbox ----------

const KINDS = ['order_placed', 'payment_received', 'low_stock', 'security_alert', 'new_review', 'order_shipped'] as const;
/** 12 for Rahim, two of each kind, the last one newest; the first 5 are read. */
const fill = async () => {
  await Notification.insertMany(
    Array.from({ length: 12 }, (_, i) => ({
      user: ids.rahim,
      key: `test:${i}`,
      type: KINDS[i % 6],
      category: NOTIFICATION_TYPES[KINDS[i % 6]],
      title: `Title ${String(i).padStart(2, '0')}`,
      message: i === 3 ? 'Costs 100% (really)' : `Message ${i}`,
      // Number 0 is from three days ago, the others are from the last seconds.
      createdAt: new Date(Date.now() - (i ? (12 - i) * 10 : 3 * 86_400_000)),
      readAt: i < 5 ? new Date() : null,
    })),
  );
};
const titles = async (query: string) => (await list('rahim', query)).notifications.map((n) => Number(n.title.slice(-2)));

describe('the list', () => {
  beforeEach(fill);

  it('newest first, in pages', async () => {
    const first = await list('rahim', 'limit=5');
    assert.deepEqual([first.total, first.page, first.pages, first.notifications.length], [12, 1, 3, 5]);
    assert.deepEqual(await titles('limit=5'), [11, 10, 9, 8, 7]);
    assert.deepEqual(await titles('limit=5&page=3'), [1, 0]);
    assert.deepEqual(await titles('limit=5&page=9'), []);
    assert.deepEqual(await titles('limit=3&sort=oldest'), [0, 1, 2]);
  });

  it('filters by category and by read or not, also together', async () => {
    assert.deepEqual(await titles('status=read'), [4, 3, 2, 1, 0]);
    assert.deepEqual(await titles('status=unread&limit=50'), [11, 10, 9, 8, 7, 6, 5]);
    assert.deepEqual(await titles('category=orders'), [11, 6, 5, 0]);
    assert.deepEqual(await titles('category=payments'), [7, 1]);
    assert.deepEqual(await titles('category=products'), [8, 2]);
    assert.deepEqual(await titles('category=account'), [9, 3]);
    assert.deepEqual(await titles('category=marketplace'), [10, 4]);
    assert.deepEqual(await titles('category=orders&status=read'), [0]);
  });

  it('searches title, message and the order', async () => {
    assert.deepEqual(await titles('search=title%2007'), [7]);
    assert.deepEqual(await titles(`search=${encodeURIComponent('100% (REALLY)')}`), [3]);
    assert.deepEqual(await titles('search=message%201&category=payments'), [1]);
    assert.deepEqual(await titles(`search=${encodeURIComponent('.*')}`), []);
    const order = await place();
    for (const search of [order.orderNumber, `#${order.orderNumber}`, order.id]) {
      const found = await list('rahim', `search=${encodeURIComponent(search)}`);
      assert.deepEqual(found.notifications.map((n) => n.order?.id), [order.id], search);
    }
  });

  it('filters by day, in Bangladesh time, also with the other filters', async () => {
    const day = (ms: number) => new Date(ms + 6 * 3_600_000).toISOString().slice(0, 10);
    const [today, threeDaysAgo, yesterday] = [day(Date.now()), day(Date.now() - 3 * 86_400_000), day(Date.now() - 86_400_000)];
    assert.deepEqual(await titles(`from=${threeDaysAgo}&to=${threeDaysAgo}`), [0]);
    assert.deepEqual(await titles(`from=${today}&limit=50`), [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
    assert.deepEqual(await titles(`to=${yesterday}`), [0]);
    assert.deepEqual(await titles(`from=${threeDaysAgo}&to=${today}&category=orders&status=read&sort=oldest`), [0]);
    assert.deepEqual(await titles(`from=${today}&search=message%201&limit=50`), [11, 10, 1]);
    assert.equal((await list('rahim', `from=${today}&limit=5&page=2`)).pages, 3);
  });

  it('refuses what it doesn’t know', async () => {
    for (const query of ['status=new', 'category=spam', 'sort=title', 'page=0', 'limit=x', 'from=yesterday', 'to=2026-13-40', 'from=2026-12-10&to=2026-12-01']) {
      assert.equal((await call('get', `/notifications?${query}`, 'rahim')).status, 400, query);
    }
    // An operator in the query is no filter at all: the query is plain text, never an object.
    assert.equal((await list('rahim', 'from[$gt]=&status[$ne]=read&limit=50')).total, 12);
  });

  it('statistics', async () => {
    const { stats } = await ok('get', '/notifications/stats', 'rahim');
    assert.deepEqual([stats.total, stats.unread, stats.read, stats.today], [12, 7, 5, 11]);
    assert.deepEqual(stats.byCategory, { orders: 4, payments: 2, products: 2, account: 2, marketplace: 2, promotions: 0, system: 0 });
    const empty = (await ok('get', '/notifications/stats', 'karim')).stats;
    assert.deepEqual([empty.total, empty.unread, empty.read, empty.today], [0, 0, 0, 0]);
  });
});

describe('read and unread', () => {
  beforeEach(fill);

  it('one by one, and the count follows at once', async () => {
    const [{ id }] = (await list('rahim')).notifications;
    const read = await ok('patch', `/notifications/${id}/read`, 'rahim');
    assert.deepEqual([read.notification.isRead, read.unread], [true, 6]);
    const again = await ok('patch', `/notifications/${id}/read`, 'rahim');
    assert.equal(again.notification.readAt, read.notification.readAt, 'the first time stays');
    const back = await ok('patch', `/notifications/${id}/unread`, 'rahim');
    assert.deepEqual([back.notification.isRead, back.notification.readAt, back.unread], [false, null, 7]);
  });

  it('all at once, only one’s own, and it stays after signing in again', async () => {
    await notify(ids.karim, 'x', { type: 'welcome', title: 'Hi', message: 'Hello' });
    const res = await ok('patch', '/notifications/mark-all-read', 'rahim');
    assert.deepEqual([res.updated, res.unread], [7, 0]);
    assert.equal(await unread('karim'), 1);
    assert.equal((await call('post', '/auth/logout', 'rahim').set('X-Requested-With', 'XMLHttpRequest')).status, 200);
    await signIn('rahim');
    for (let i = 0; i < 12; i++) assert.ok((await list('rahim', `search=${encodeURIComponent(`Title ${String(i).padStart(2, '0')}`)}`)).notifications[0].isRead);
  });

  it('the unread count comes with the newest one', async () => {
    const body = await ok('get', '/notifications/unread-count', 'rahim');
    assert.deepEqual([body.unread, body.latest.title], [7, 'Title 11']);
    assert.equal((await ok('get', '/notifications/unread-count', 'karim')).latest, null);
  });
});

describe('deleting', () => {
  beforeEach(fill);

  it('one', async () => {
    const [{ id }] = (await list('rahim')).notifications;
    assert.equal((await ok('delete', `/notifications/${id}`, 'rahim')).unread, 6);
    assert.deepEqual([(await list('rahim')).total, (await ok('get', '/notifications/stats', 'rahim')).stats.total], [11, 11]);
    for (const [method, path] of [['delete', ''], ['patch', '/read'], ['patch', '/unread']] as const) {
      assert.equal((await call(method, `/notifications/${id}${path}`, 'rahim')).status, 404);
    }
  });

  it('all, only one’s own', async () => {
    await notify(ids.karim, 'x', { type: 'welcome', title: 'Hi', message: 'Hello' });
    const res = await ok('delete', '/notifications/clear-all', 'rahim');
    assert.deepEqual([res.deleted, res.unread], [12, 0]);
    assert.deepEqual([(await list('rahim')).total, (await list('karim')).total], [0, 1]);
  });
});

describe('messages from the team', () => {
  const OFFER = {
    title: 'Winter sale',
    content: 'Up to 30% off warm clothes this week.',
    category: 'promotional',
    channels: { inApp: true, email: false },
    audience: { type: 'roles', roles: ['customer'] },
    cta: { label: 'Shop now', link: '/shop' },
  };
  /** Offers are only for those who ask for them. */
  const wantOffers = (...who: Who[]) => NotificationPreference.insertMany(who.map((w) => ({ userId: ids[w], preferences: { promotionalOffers: { inApp: true } } })));
  const inbox = async (who: Who, category: string) => (await list(who, `category=${category}`)).notifications;
  /** Saved as a draft, sent, and the sending finished. */
  const broadcast = async (change: object = {}) => {
    const { message } = await ok('post', '/admin/messages', 'admin', { ...OFFER, ...change });
    await ok('post', `/admin/messages/${message.id}/send`, 'admin', { confirm: true });
    await processDueMessages();
    return (await ok('get', `/admin/messages/${message.id}`, 'admin')).message;
  };

  it('an offer reaches the customers, and only them', async () => {
    await wantOffers('rahim', 'karim', 'gadget', 'admin');
    const sent = await broadcast();
    assert.deepEqual([sent.status, sent.stats.recipients, sent.stats.inApp.sent, sent.createdBy], ['sent', 2, 2, 'Admin User']);
    for (const who of ['rahim', 'karim'] as const) {
      const [n] = await inbox(who, 'promotions');
      assert.deepEqual([n.type, n.category, n.title, n.link, n.isRead], ['promotion', 'promotions', 'Winter sale', `/messages/${sent.id}`, false]);
      assert.equal(await unread(who), 1);
    }
    for (const who of ['gadget', 'books', 'admin'] as const) assert.equal((await list(who)).total, 0, who);
    const { messages, total } = await ok('get', '/admin/messages', 'admin');
    assert.deepEqual([total, messages[0].title, messages[0].audienceLabel], [1, 'Winter sale', 'All customers']);
  });

  it('a system update for sellers, and for every role but deactivated accounts', async () => {
    await broadcast({ category: 'product_update', audience: { type: 'roles', roles: ['seller'] }, title: 'New seller tools', cta: null });
    assert.deepEqual((await inbox('gadget', 'system')).map((n) => n.type), ['system_update']);
    assert.equal((await list('rahim')).total, 0);
    await User.updateOne({ _id: ids.karim }, { $set: { isActive: false } });
    const all = await broadcast({ category: 'maintenance', audience: { type: 'roles', roles: ['customer', 'seller', 'admin'] }, title: 'Maintenance tonight' });
    assert.equal(all.stats.inApp.sent, 4);
    assert.equal(await Notification.countDocuments({ user: ids.karim }), 0);
  });

  it('a list given twice the same key is saved once per account', async () => {
    await wantOffers('rahim', 'karim', 'gadget');
    const notice = { type: 'promotion', title: 'Offer', message: 'An offer for you' } as const;
    assert.deepEqual(await notifyMany([ids.rahim, ids.karim], 'adminmsg:test', notice), { saved: 2, ok: true });
    assert.deepEqual(await notifyMany([ids.rahim, ids.karim, ids.gadget], 'adminmsg:test', notice), { saved: 1, ok: true });
    assert.deepEqual([await unread('rahim'), await unread('karim'), await unread('gadget')], [1, 1, 1]);
  });

  it('only admins can write one, and only a proper one', async () => {
    assert.equal((await call('post', '/admin/messages', undefined, OFFER)).status, 401);
    for (const who of ['rahim', 'gadget'] as const) {
      assert.equal((await call('post', '/admin/messages', who, OFFER)).status, 403, who);
      assert.equal((await call('get', '/admin/messages', who)).status, 403, who);
    }
    const bad = [
      { cta: { label: 'Go', link: 'http://evil.example' } },
      { cta: { label: 'Go', link: '//evil.example' } },
      { cta: { label: 'Go', link: 'javascript:alert(1)' } },
      { title: '' },
      { title: '<b>Sale</b>' },
      { content: 'Short' },
      { category: 'orders' },
      { audience: { type: 'admins' } },
      { channels: { inApp: false, email: false } },
      { userId: ids.rahim },
    ];
    for (const change of bad) {
      const res = await call('post', '/admin/messages', 'admin', { ...OFFER, ...change });
      assert.deepEqual([res.status, res.body.success], [400, false], JSON.stringify(change));
    }
    assert.equal(await Notification.countDocuments(), 0);
  });
});

describe('privacy', () => {
  it('needs a signed-in user', async () => {
    const id = 'f'.repeat(24);
    const routes: [Method, string][] = [
      ['get', ''],
      ['get', '/unread-count'],
      ['get', '/stats'],
      ['patch', '/mark-all-read'],
      ['delete', '/clear-all'],
      ['patch', `/${id}/read`],
      ['patch', `/${id}/unread`],
      ['delete', `/${id}`],
    ];
    for (const [method, path] of routes) assert.equal((await call(method, `/notifications${path}`)).status, 401, `${method} ${path}`);
  });

  it('somebody else’s can’t be seen, changed or deleted, not even by an admin', async () => {
    await place();
    const [mine] = (await list('rahim')).notifications;
    for (const who of ['karim', 'gadget', 'admin'] as const) {
      // An id in the request changes nothing: the token says who it is.
      for (const query of ['limit=50', `userId=${ids.rahim}&user=${ids.rahim}`]) {
        assert.ok(!(await list(who, query)).notifications.some((n) => n.id === mine.id));
      }
      for (const [method, path] of [['patch', '/read'], ['patch', '/unread'], ['delete', '']] as const) {
        assert.equal((await call(method, `/notifications/${mine.id}${path}`, who)).status, 404);
      }
    }
    assert.deepEqual((await list('rahim')).notifications[0], mine);
  });

  it('refuses an invalid id, and sends nothing internal', async () => {
    for (const [method, path] of [['patch', '/read'], ['patch', '/unread'], ['delete', '']] as const) {
      const res = await call(method, `/notifications/not-an-id${path}`, 'rahim');
      assert.deepEqual([res.status, res.body.success], [400, false]);
    }
    await place();
    const [n] = (await list('rahim')).notifications;
    assert.deepEqual(Object.keys(n).sort(), ['category', 'createdAt', 'details', 'gone', 'id', 'isRead', 'link', 'message', 'order', 'priceDrop', 'productId', 'readAt', 'stockQuantity', 'title', 'type']);
  });
});
