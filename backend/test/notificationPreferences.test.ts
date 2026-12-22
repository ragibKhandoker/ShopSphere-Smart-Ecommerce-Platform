// Notification settings (docs/NOTIFICATION_PREFERENCES.md): the defaults, saving them, whose they are, and above
// all that they decide what is delivered, on the site and by email each by itself.
//
//   npm test
//
// In-memory MongoDB, and a small fake SMTP server on this machine: no email leaves it.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import net from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { NotificationPreferenceCategory } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

// ---------- Fake SMTP server ----------

/** busy: "try later", as when the mail provider is down. */
let busy = false;
const inbox: { to: string; raw: string }[] = [];

const smtp = net.createServer((socket) => {
  socket.on('error', () => {});
  let buffer = '';
  let inData = false;
  let to = '';
  socket.write('220 fake\r\n');
  socket.on('data', (chunk) => {
    buffer += chunk.toString('latin1');
    for (;;) {
      const end = buffer.indexOf(inData ? '\r\n.\r\n' : '\r\n');
      if (end < 0) return;
      const part = buffer.slice(0, end);
      buffer = buffer.slice(end + (inData ? 5 : 2));
      if (inData) {
        inData = false;
        inbox.push({ to, raw: part.replace(/=\r\n/g, '').replace(/=3D/g, '=') });
        socket.write('250 queued\r\n');
      } else if (/^EHLO/i.test(part)) socket.write('250-fake\r\n250 AUTH PLAIN\r\n');
      else if (/^RCPT/i.test(part)) {
        to = /<(.*)>/.exec(part)?.[1] ?? '';
        socket.write(busy ? '451 4.3.0 try later\r\n' : '250 ok\r\n');
      } else if (/^DATA/i.test(part)) {
        inData = true;
        socket.write('354 go\r\n');
      } else socket.write('250 ok\r\n');
    }
  });
});
await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));

// ---------- Setup ----------

const MANY = '100000';
Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  CLIENT_URL: 'https://shop.example.com',
  EMAIL_HOST: '127.0.0.1',
  EMAIL_PORT: String((smtp.address() as net.AddressInfo).port),
  EMAIL_USER: 'shop@example.com',
  EMAIL_PASS: 'smtp-secret',
  EMAIL_FROM: 'ShopSphere <shop@example.com>',
  EMAIL_REQUIRE_TLS: 'false',
  LOGIN_RATE_LIMIT: MANY,
  LOGIN_GUESS_DAILY_LIMIT: MANY,
  PRODUCT_WRITE_RATE_LIMIT: MANY,
  ORDER_PLACE_RATE_LIMIT: MANY,
  SELLER_ORDER_RATE_LIMIT: MANY,
  ORDER_CANCEL_RATE_LIMIT: MANY,
  MESSAGE_SEND_RATE_LIMIT: MANY,
  MESSAGE_WRITE_RATE_LIMIT: MANY,
  NOTIFICATION_PREFERENCES_RATE_LIMIT: MANY,
});
for (const name of ['EMAIL_SECURE', 'JWT_SECRET', 'RATE_LIMIT_STORE', 'EMAIL_WORKER', 'STOCK_ALERT_EMAILS', 'CUSTOMER_ALERT_EMAILS']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Category } = await import('../src/models/Category.js');
const { default: Order } = await import('../src/models/Order.ts');
const { default: Wishlist } = await import('../src/models/Wishlist.ts');
const { default: StoreFollow } = await import('../src/models/StoreFollow.ts');
const { default: StockNotification } = await import('../src/models/StockNotification.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { default: Notification } = await import('../src/models/Notification.ts');
const { default: NotificationPreference, PREFERENCE_CATEGORIES } = await import('../src/models/NotificationPreference.ts');
const { processEmailQueue } = await import('../src/services/emailService.ts');
const { sendNewDeviceAlert, sendSecurityAlert } = await import('../src/services/accountNotifications.ts');
const { notify } = await import('../src/services/notifications.ts');
const { processDueMessages } = await import('../src/services/adminMessages.ts');

const PASSWORD = 'Secret123';
const PATH = '/notifications/preferences';
type Who = 'rahim' | 'karim' | 'gazi' | 'admin';
const tokens = {} as Record<Who, string>;
const ids = {} as Record<Who, mongoose.Types.ObjectId>;
const address = { fullName: 'Rahim Ahmed', phone: '+8801712345678', street: 'House 12, Road 5', city: 'Dhaka', state: 'Dhaka', postalCode: '1212', country: 'Bangladesh', isDefault: true };
const people: Record<Who, Record<string, unknown>> = {
  rahim: { name: 'Rahim Ahmed', addresses: [address] },
  karim: { name: 'Karim Uddin', addresses: [address] },
  gazi: { name: 'Gazi Owner', phone: '01711111111', role: 'seller', seller: { shopName: 'Gadget House', slug: 'gadget-house', businessType: 'individual', status: 'approved', appliedAt: new Date() } },
  admin: { name: 'Admin User', role: 'admin' },
};

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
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

const ON = { inApp: true, email: true };
const OFF = { inApp: false, email: false };
const SITE = { inApp: true, email: false };
const MAIL = { inApp: false, email: true };
const prefer = async (who: Who, body: object) => (await ok('patch', PATH, who, body)).preferences;
const settings = async (who: Who) => (await ok('get', PATH, who)).preferences;

const product = (extra: Record<string, unknown> = {}) =>
  Product.create({ title: 'Galaxy Phone', brand: 'Samsung', category: 'phones', price: 1000, stock: 50, image: 'https://example.com/p.jpg', seller: ids.gazi, ...extra });

/** Waits for what a request started in the background, and for the emails. */
const settle = async () => {
  for (let i = 0; i < 200 && (await Order.exists({ 'pendingEmails.0': { $exists: true } })); i++) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 120));
  await processEmailQueue();
};
const buy = async (who: Who = 'rahim', quantity = 1) => {
  const p = await product();
  const addressId = String(((await User.findById(ids[who]).lean()) as unknown as { addresses: { _id: unknown }[] }).addresses[0]._id);
  const { order } = await ok('post', '/orders', who, { items: [{ productId: String(p._id), quantity }], addressId, paymentMethod: 'cod' });
  await settle();
  return String(order.id);
};
const step = async (id: string, ...statuses: string[]) => {
  for (const status of statuses) await ok('patch', `/seller/orders/${id}/status`, 'gazi', { status });
  await settle();
};
/** Types of the account's notifications, oldest first: from the history people see. */
const types = async (who: Who): Promise<string[]> => (await ok('get', '/notifications?limit=50&sort=oldest', who)).notifications.map((n: { type: string }) => n.type);
const mails = (who: Who) =>
  inbox.filter((m) => m.to === `${who}@example.com`).map((m) => /^Subject: (.*(?:\r?\n .*)*)/m.exec(m.raw)?.[1].replace(/\r?\n /g, ' ').trim() ?? '');
const heard = async (who: Who) => [(await types(who)).length, mails(who).length];

let mongo: MongoMemoryServer;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([User, Product, EmailJob, Notification, NotificationPreference, Order, Wishlist, StockNotification, StoreFollow].map((m) => (m as mongoose.Model<unknown>).init()));
  await Category.create({ name: 'Phones', slug: 'phones' });
  for (const who of Object.keys(people) as Who[]) {
    const user = await User.create({ email: `${who}@example.com`, password: PASSWORD, isEmailVerified: true, ...people[who] });
    ids[who] = user._id;
    const res = await request(app).post('/api/v1/auth/login').send({ email: `${who}@example.com`, password: PASSWORD });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[who] = res.body.data.accessToken;
  }
  await settle();
});
after(async () => {
  await settle();
  await mongoose.disconnect();
  await mongo.stop();
  smtp.close();
});
beforeEach(async () => {
  busy = false;
  await settle();
  await Promise.all([Product, EmailJob, Notification, NotificationPreference, Order, Wishlist, StockNotification, StoreFollow].map((m) => (m as mongoose.Model<unknown>).deleteMany({})));
  await User.collection.updateMany({}, { $unset: { notificationPreferences: 1 } });
  inbox.length = 0;
});

// ---------- The settings ----------

describe('settings', () => {
  it('a new account has the defaults, and nothing is stored for it', async () => {
    assert.deepEqual(await settings('rahim'), {
      orderUpdates: ON,
      paymentUpdates: ON,
      priceDropAlerts: ON,
      backInStockAlerts: ON,
      wishlistUpdates: SITE,
      messages: SITE,
      promotionalOffers: OFF,
      referralUpdates: ON,
      securityAlerts: ON,
      accountUpdates: ON,
    });
    assert.equal(await NotificationPreference.countDocuments(), 0);
  });

  it('sellers also have the ones about their shop', async () => {
    const all = await settings('gazi');
    assert.deepEqual(
      Object.fromEntries(Object.entries(all).filter(([k]) => k.startsWith('seller'))),
      { sellerOrders: ON, sellerInventory: ON, sellerProducts: ON, sellerCustomers: SITE, sellerSales: SITE },
    );
    assert.ok(all.orderUpdates, 'they shop with the same account');
  });

  it('changing one channel leaves the other, and every other category, alone', async () => {
    const before = await settings('rahim');
    assert.deepEqual(await prefer('rahim', { orderUpdates: { email: false } }), { ...before, orderUpdates: SITE });
    assert.deepEqual(await prefer('rahim', { priceDropAlerts: { inApp: false } }), { ...before, orderUpdates: SITE, priceDropAlerts: MAIL });
    assert.deepEqual(await prefer('rahim', { orderUpdates: { inApp: false } }), { ...before, orderUpdates: OFF, priceDropAlerts: MAIL });
    assert.deepEqual(await settings('rahim'), { ...before, orderUpdates: OFF, priceDropAlerts: MAIL });
    assert.equal(await NotificationPreference.countDocuments({ userId: ids.rahim }), 1);
  });

  it('many first changes at the same moment make one document and lose nothing', async () => {
    const all = Object.keys(PREFERENCE_CATEGORIES).filter((c) => PREFERENCE_CATEGORIES[c as NotificationPreferenceCategory].roles.includes('customer'));
    await Promise.all(all.flatMap((c) => [prefer('rahim', { [c]: { inApp: false } }), prefer('rahim', { [c]: { email: true } })]));
    assert.deepEqual(await settings('rahim'), Object.fromEntries(all.map((c) => [c, MAIL])));
    assert.equal(await NotificationPreference.countDocuments(), 1);
  });

  it('what was switched off before this feature stays off until it is chosen again', async () => {
    const old = (notificationPreferences: object) => User.collection.updateOne({ _id: ids.rahim }, { $set: { notificationPreferences } });
    await old({ email: false });
    let now = await settings('rahim');
    assert.deepEqual([now.priceDropAlerts, now.wishlistUpdates, now.orderUpdates], [SITE, SITE, ON]);
    await old({ priceDrop: false, inApp: false, email: true });
    now = await settings('rahim');
    assert.deepEqual([now.priceDropAlerts, now.wishlistUpdates], [OFF, MAIL]);
    now = await prefer('rahim', { priceDropAlerts: { email: true } });
    assert.deepEqual([now.priceDropAlerts, now.wishlistUpdates], [MAIL, MAIL]);
  });

  it('signing in again doesn’t reset them', async () => {
    await prefer('rahim', { orderUpdates: { email: false } });
    await request(app).post('/api/v1/auth/login').send({ email: 'rahim@example.com', password: PASSWORD }).expect(200);
    assert.deepEqual((await settings('rahim')).orderUpdates, SITE);
  });

  it('are only ever one’s own, and need a signed-in user', async () => {
    for (const method of ['get', 'patch'] as const) assert.equal((await call(method, PATH, undefined, { orderUpdates: OFF })).status, 401);
    await prefer('rahim', { orderUpdates: OFF });
    assert.deepEqual((await settings('karim')).orderUpdates, ON);
    const named = await call('patch', PATH, 'rahim', { userId: String(ids.karim), orderUpdates: OFF });
    assert.equal(named.status, 400);
    const asked = (await ok('get', `${PATH}?userId=${ids.rahim}`, 'karim')).preferences;
    assert.deepEqual(asked.orderUpdates, ON, 'the query names nobody');
    assert.equal(await NotificationPreference.countDocuments(), 1);
  });

  it('refuses anything but known switches with true or false', async () => {
    const bad = [{}, { orderUpdates: {} }, { orderUpdates: true }, { orderUpdates: { email: 'false' } }, { orderUpdates: { email: null } }, { orderUpdates: { email: 0 } }, { orderUpdates: { sms: true } }, { parties: ON }, { $set: { x: 1 } }, { 'preferences.orderUpdates': ON }];
    for (const body of bad) {
      const res = await call('patch', PATH, 'rahim', body);
      assert.deepEqual([res.status, res.body.success], [400, false], JSON.stringify(body));
    }
    // A customer has no shop, an admin no shopping.
    assert.equal((await call('patch', PATH, 'rahim', { sellerOrders: OFF })).status, 400);
    assert.equal((await call('patch', PATH, 'admin', { orderUpdates: OFF })).status, 400);
    assert.deepEqual(await settings('admin'), {});
    assert.equal(await NotificationPreference.countDocuments(), 0);
  });
});

// ---------- Delivery: the two channels ----------

describe('an order, by the customer’s settings', () => {
  const cases: [string, object, number, number][] = [
    ['both on', ON, 1, 1],
    ['only on the site', SITE, 1, 0],
    ['only by email', MAIL, 0, 1],
    ['both off', OFF, 0, 0],
  ];
  for (const [name, channels, onSite, byEmail] of cases) {
    it(name, async () => {
      await prefer('rahim', { orderUpdates: channels });
      await buy();
      assert.deepEqual(await heard('rahim'), [onSite, byEmail]);
      const { unread } = await ok('get', '/notifications/unread-count', 'rahim');
      assert.equal(unread, onSite);
      assert.equal(await Notification.countDocuments({ user: ids.rahim }), onSite, 'no hidden record either');
      assert.equal(await EmailJob.countDocuments({ user: ids.rahim }), byEmail);
      // The event is done: it isn't tried for ever because somebody switched it off.
      assert.equal(await Order.countDocuments({ 'pendingEmails.0': { $exists: true } }), 0);
      assert.deepEqual(await heard('gazi'), [1, 1], 'the seller has their own settings');
    });
  }

  it('the next step already follows a change', async () => {
    const id = await buy();
    assert.deepEqual(await heard('rahim'), [1, 1]);
    await prefer('rahim', { orderUpdates: { email: false } });
    await step(id, 'confirmed', 'processing');
    assert.deepEqual([await types('rahim'), mails('rahim').length], [['order_placed', 'order_confirmed', 'order_processing'], 1]);
    await prefer('rahim', { orderUpdates: { inApp: false, email: true } });
    await step(id, 'packed', 'shipped');
    assert.equal((await types('rahim')).length, 3);
    assert.equal(mails('rahim').length, 3);
  });

  it('payments are a setting of their own', async () => {
    await prefer('rahim', { orderUpdates: OFF });
    const id = await buy();
    await step(id, 'confirmed', 'processing', 'packed', 'shipped', 'out_for_delivery', 'delivered');
    await ok('patch', `/orders/${id}/payment`, 'admin', { status: 'paid' });
    await settle();
    assert.deepEqual([await types('rahim'), mails('rahim').length], [['payment_received'], 1]);
  });
});

describe('the mail server', () => {
  it('being down doesn’t touch the site, and an email switched off while it waits is never sent', async () => {
    busy = true;
    await buy('rahim');
    await buy('karim');
    assert.deepEqual([await heard('rahim'), await heard('karim')], [[1, 0], [1, 0]]);
    await prefer('rahim', { orderUpdates: { email: false } });
    busy = false;
    await EmailJob.updateMany({}, { $set: { nextAttemptAt: new Date(0) } });
    await processEmailQueue();
    assert.deepEqual([await heard('rahim'), await heard('karim')], [[1, 0], [1, 1]]);
    assert.equal(await EmailJob.countDocuments({ status: 'pending' }), 0);
  });

  it('an event reported twice is delivered once on each channel', async () => {
    const id = await buy();
    const { queueOrderEmails } = await import('../src/services/orderNotifications.ts');
    await Order.updateOne({ _id: id }, { $set: { pendingEmails: ['placed'] } });
    await Promise.all([queueOrderEmails(id), queueOrderEmails(id)]);
    await settle();
    assert.deepEqual(await heard('rahim'), [1, 1]);
  });
});

// ---------- Sellers ----------

describe('sellers', () => {
  it('orders: each channel by itself, without a word less to the customer', async () => {
    await prefer('gazi', { sellerOrders: { inApp: false } });
    await buy();
    assert.deepEqual([await heard('gazi'), await heard('rahim')], [[0, 1], [1, 1]]);
    await prefer('gazi', { sellerOrders: { inApp: true, email: false } });
    await buy();
    assert.deepEqual([await types('gazi'), mails('gazi').length], [['new_order'], 1]);
  });

  it('stock alerts', async () => {
    const p = await product({ stock: 20, lowStockThreshold: 5, inventoryAlertStatus: 'normal' });
    await prefer('gazi', { sellerInventory: { inApp: false } });
    await ok('put', `/products/${p._id}`, 'gazi', { stock: 3 });
    await settle();
    assert.deepEqual([await types('gazi'), mails('gazi')], [[], ['Low Stock Alert: Your Product Needs Restocking']]);
    await prefer('gazi', { sellerInventory: OFF });
    await ok('put', `/products/${p._id}`, 'gazi', { stock: 0 });
    await settle();
    assert.deepEqual(await heard('gazi'), [0, 1]);
    assert.equal(await Product.countDocuments({ 'inventoryAlert.due': true }), 0);
  });

  it('news about customers comes by email once it is switched on, with a way to switch it off', async () => {
    await ok('post', '/stores/gadget-house/follow', 'rahim');
    await settle();
    assert.deepEqual([await types('gazi'), mails('gazi').length], [['new_follower'], 0]);
    await prefer('gazi', { sellerCustomers: { inApp: false, email: true } });
    await ok('post', '/stores/gadget-house/follow', 'karim');
    await settle();
    assert.deepEqual([(await types('gazi')).length, mails('gazi')], [1, ['New follower']]);
    const raw = inbox.find((m) => m.to === 'gazi@example.com')!.raw;
    assert.ok(raw.includes('https://shop.example.com/settings/notifications'));
    const job = await EmailJob.findOne({ template: 'notice' }).lean();
    assert.deepEqual([job?.type, job?.status], ['activity', 'sent']);
  });

  it('what an admin does to a product', async () => {
    const p = await product({ inventoryAlertStatus: 'normal' });
    await ok('put', `/products/${p._id}`, 'admin', { price: 1200 });
    await settle();
    assert.deepEqual([await types('gazi'), mails('gazi')], [['product_updated'], ['Product updated']]);
    await prefer('gazi', { sellerProducts: OFF });
    await ok('put', `/products/${p._id}`, 'admin', { price: 1300 });
    await settle();
    assert.deepEqual(await heard('gazi'), [1, 1]);
  });
});

// ---------- Back in stock ----------

describe('back in stock', () => {
  const restock = async (channels: object) => {
    const p = await product({ stock: 0, inventoryAlertStatus: 'sold_out' });
    await prefer('rahim', { backInStockAlerts: channels });
    const answer = await ok('post', '/stock-notifications/subscribe', 'rahim', { productId: String(p._id) });
    await ok('put', `/products/${p._id}`, 'gazi', { stock: 10 });
    await settle();
    const sub = await StockNotification.findOne({ user: ids.rahim }).lean();
    return { p, answer, sub };
  };

  it('only on the site: told there, and done', async () => {
    const { sub } = await restock(SITE);
    assert.deepEqual([await types('rahim'), mails('rahim').length, sub?.status], [['back_in_stock'], 0, 'notified']);
  });

  it('only by email', async () => {
    const { sub } = await restock(MAIL);
    assert.deepEqual([await heard('rahim'), sub?.status], [[0, 1], 'notified']);
  });

  it('both off: nothing comes, the customer is warned, and it keeps waiting for the next restock', async () => {
    const { p, answer, sub } = await restock(OFF);
    assert.match(answer.message, /switched off/);
    assert.equal(answer.alertsOff, true);
    assert.deepEqual([await heard('rahim'), sub?.status], [[0, 0], 'pending']);
    await ok('put', `/products/${p._id}`, 'gazi', { stock: 0 });
    await settle();
    await prefer('rahim', { backInStockAlerts: ON });
    await ok('put', `/products/${p._id}`, 'gazi', { stock: 5 });
    await settle();
    assert.deepEqual(await heard('rahim'), [1, 1]);
  });

  it('email switched off while it waits in the queue', async () => {
    busy = true;
    const { p } = await restock(ON);
    await prefer('rahim', { backInStockAlerts: { email: false } });
    busy = false;
    await EmailJob.updateMany({}, { $set: { nextAttemptAt: new Date(0) } });
    await processEmailQueue();
    const sub = await StockNotification.findOne({ product: p._id }).lean();
    assert.deepEqual([await heard('rahim'), sub?.status, await EmailJob.countDocuments({ template: 'backInStock' })], [[1, 0], 'notified', 0]);
  });

  it('a guest has no settings and always gets the email they asked for', async () => {
    const p = await product({ stock: 0, inventoryAlertStatus: 'sold_out' });
    await request(app).post('/api/v1/stock-notifications/subscribe').send({ productId: String(p._id), email: 'guest@example.com' }).expect(201);
    await ok('put', `/products/${p._id}`, 'gazi', { stock: 10 });
    await settle();
    assert.equal(inbox.filter((m) => m.to === 'guest@example.com').length, 1);
  });
});

// ---------- Security ----------

describe('security', () => {
  const account = async () => ({ _id: ids.rahim, name: 'Rahim Ahmed', email: 'rahim@example.com' });

  it('a changed password and a paused sign-in are always reported, whatever is switched off', async () => {
    await prefer('rahim', { securityAlerts: OFF, promotionalOffers: OFF, accountUpdates: OFF });
    for (const event of ['password_changed', 'password_reset', 'email_changed', 'sign_in_paused', 'two_factor_disabled'] as const) await sendSecurityAlert(await account(), event);
    await settle();
    assert.deepEqual(await heard('rahim'), [5, 5]);
  });

  it('news of a sign-in from a new device follows the setting', async () => {
    const device = { userAgent: 'Mozilla/5.0 (Windows NT 10.0) Chrome/130', ip: '10.0.0.1', location: '', at: new Date(), revokedAt: null };
    await prefer('rahim', { securityAlerts: { email: false } });
    await sendNewDeviceAlert(await account(), device);
    await settle();
    assert.deepEqual(await heard('rahim'), [1, 0]);
    await prefer('rahim', { securityAlerts: { inApp: false, email: true } });
    await sendNewDeviceAlert(await account(), { ...device, ip: '10.0.0.2' });
    await settle();
    assert.deepEqual(await heard('rahim'), [1, 1]);
  });

  it('refusing offers changes nothing about security alerts', async () => {
    const before = await settings('rahim');
    const now = await prefer('rahim', { promotionalOffers: OFF });
    assert.deepEqual(now.securityAlerts, before.securityAlerts);
  });
});

// ---------- Offers and announcements ----------

describe('offers', () => {
  const OFFER = {
    title: 'Winter sale',
    content: 'Up to 30% off warm clothes this week.',
    category: 'promotional',
    channels: { inApp: true, email: true },
    audience: { type: 'roles', roles: ['customer'] },
    cta: { label: 'Shop now', link: '/shop' },
  };
  const send = async (change: object = {}) => {
    const draft = await ok('post', '/admin/messages', 'admin', { ...OFFER, ...change });
    await ok('post', `/admin/messages/${draft.message.id}/send`, 'admin', { confirm: true });
    await processDueMessages();
    await settle();
    const { message } = await ok('get', `/admin/messages/${draft.message.id}`, 'admin');
    const { inApp, email } = message.stats;
    return { reached: [inApp.sent, email.queued + email.sent], message: `${inApp.sent} in the app, ${email.queued + email.sent} by email` };
  };

  it('go to nobody who didn’t ask, and to the others only the way they asked', async () => {
    assert.deepEqual((await send()).reached, [0, 0]);
    await prefer('rahim', { promotionalOffers: { email: true } });
    await prefer('karim', { promotionalOffers: { inApp: true } });
    const { reached, message } = await send();
    assert.deepEqual(reached, [1, 1]);
    assert.equal(message, '1 in the app, 1 by email');
    assert.deepEqual([await heard('rahim'), await heard('karim')], [[0, 1], [1, 0]]);
    const { raw } = inbox.find((m) => m.to === 'rahim@example.com')!;
    for (const part of ['Subject: Winter sale', 'https://shop.example.com/shop', 'Unsubscribe from offers', 'https://shop.example.com/settings/notifications']) assert.ok(raw.includes(part), part);
  });

  it('opting out stops one that is already queued', async () => {
    await prefer('rahim', { promotionalOffers: { email: true } });
    busy = true;
    await send();
    await prefer('rahim', { promotionalOffers: { email: false } });
    busy = false;
    await EmailJob.updateMany({}, { $set: { nextAttemptAt: new Date(0) } });
    await processEmailQueue();
    assert.deepEqual([mails('rahim').length, await EmailJob.countDocuments()], [0, 0]);
  });

  it('opting out leaves order emails alone', async () => {
    await prefer('rahim', { promotionalOffers: OFF });
    await buy();
    assert.deepEqual(await heard('rahim'), [1, 1]);
  });

  it('are only emailed when the admin chose that, and only to a confirmed address', async () => {
    await prefer('rahim', { promotionalOffers: ON });
    assert.deepEqual((await send({ channels: { inApp: true, email: false } })).reached, [1, 0]);
    await User.updateOne({ _id: ids.rahim }, { $set: { isEmailVerified: false } });
    assert.deepEqual((await send()).reached, [1, 0]);
    await User.updateOne({ _id: ids.rahim }, { $set: { isEmailVerified: true } });
  });

  it('a system update follows Account updates instead', async () => {
    await prefer('karim', { accountUpdates: { inApp: false } });
    assert.deepEqual((await send({ category: 'maintenance', title: 'Maintenance tonight' })).reached, [1, 2]);
    assert.deepEqual([await types('rahim'), await types('karim')], [['system_update'], []]);
  });
});

// ---------- Failing safely, privacy ----------

describe('when the settings can’t be read', () => {
  it('nothing is delivered on a guess, and the caller knows to try again', async (t) => {
    t.mock.method(NotificationPreference, 'find', () => {
      throw new Error('database away');
    });
    t.mock.method(console, 'error', () => {});
    const notice = { type: 'order_placed', title: 'Order placed', message: 'Your order has been placed' } as const;
    assert.equal(await notify(ids.rahim, 'order:x:placed', notice), false);
    t.mock.restoreAll();
    assert.equal(await notify(ids.rahim, 'order:x:placed', notice), true);
    assert.equal((await types('rahim')).length, 1);
  });
});
