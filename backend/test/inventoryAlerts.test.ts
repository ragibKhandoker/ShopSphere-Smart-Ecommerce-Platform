// Low-stock and sold-out alerts for sellers (docs/INVENTORY_ALERTS.md): when one is made, that none comes twice
// or is missed, the emails, and the API of the Inventory Alerts page.
//
//   npm test
//
// In-memory MongoDB, and a small fake SMTP server on this machine: no email leaves it.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import net from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

// ---------- Fake SMTP server ----------

/** busy: "try later" (tried again). */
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
        const answer = busy ? '451 4.3.0 try later\r\n' : '250 ok\r\n';
        socket.write(answer);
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
  RATE_LIMIT_MAX_REQUESTS: MANY,
  PRODUCT_WRITE_RATE_LIMIT: MANY,
  ORDER_PLACE_RATE_LIMIT: MANY,
  // A seller's new product can be ordered at once: its checks are in listingModeration.test.ts.
  LISTING_MODERATION_ENABLED: 'false',
  // Small, for the test about it: only `other` sends that many.
  STOCK_THRESHOLD_RATE_LIMIT: '40',
});
for (const name of ['EMAIL_SECURE', 'JWT_SECRET', 'RATE_LIMIT_STORE', 'EMAIL_WORKER', 'STOCK_ALERT_EMAILS']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Category } = await import('../src/models/Category.js');
const { default: Order } = await import('../src/models/Order.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { default: Notification } = await import('../src/models/Notification.ts');
const { processEmailQueue } = await import('../src/services/emailService.ts');
const { notify } = await import('../src/services/notifications.ts');
const { baselineStockAlerts, checkStockAlerts, sweepStockAlerts } = await import('../src/services/stockAlerts.ts');

const PASSWORD = 'Secret123';
type Who = 'rahim' | 'gazi' | 'other' | 'pending' | 'admin';
const tokens = {} as Record<Who, string>;
const ids = {} as Record<Who, mongoose.Types.ObjectId>;
const address = { fullName: 'Rahim Ahmed', phone: '+8801712345678', street: 'House 12, Road 5', city: 'Dhaka', state: 'Dhaka', postalCode: '1212', country: 'Bangladesh', isDefault: true };
const shop = (shopName: string, slug: string, phone: string, status = 'approved') => ({
  name: `${shopName} Owner`,
  phone,
  role: 'seller',
  seller: { shopName, slug, businessType: 'individual', status, appliedAt: new Date() },
});
const people: Record<Who, Record<string, unknown>> = {
  rahim: { name: 'Rahim Ahmed', addresses: [address] },
  gazi: shop('Gadget House', 'gadget-house', '01711111111'),
  other: shop('Book Corner', 'book-corner', '01722222222'),
  pending: shop('New Shop', 'new-shop', '01733333333', 'pending'),
  admin: { name: 'Admin User', role: 'admin' },
};

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
const call = (method: Method, url: string, who?: Who) => {
  const req = request(app)[method](`/api/v1${url}`);
  return who ? req.set('Authorization', `Bearer ${tokens[who]}`) : req;
};
const ok = async (method: Method, url: string, who: Who, body?: object) => {
  const res = await (body ? call(method, url, who).send(body) : call(method, url, who));
  assert.ok(res.status < 300, `${method} ${url}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};

/** A product of gazi's, unless it says otherwise. */
const product = (stock: number, extra: Record<string, unknown> = {}) =>
  Product.create({ title: 'Samsung Galaxy S25', brand: 'Samsung', category: 'phones', price: 1200, stock, image: 'https://example.com/p.jpg', seller: ids.gazi, ...extra });

/** Waits for what a request started in the background, and for the emails. */
const settle = async () => {
  await new Promise((r) => setTimeout(r, 150));
  await processEmailQueue();
};
const setStock = async (id: unknown, stock: number, who: Who = 'gazi') => {
  await ok('put', `/products/${id}`, who, { stock });
  await settle();
};
const addressId = async () => String(((await User.findById(ids.rahim).lean()) as unknown as { addresses: { _id: unknown }[] }).addresses[0]._id);
const order = async (id: unknown, quantity: number) =>
  call('post', '/orders', 'rahim').send({ items: [{ productId: String(id), quantity }], addressId: await addressId(), paymentMethod: 'cod' });
const buy = async (id: unknown, quantity: number) => {
  const res = await order(id, quantity);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  await settle();
  return String(res.body.order.id);
};

type Alert = { id: string; type: string; message: string; stockQuantity: number; isRead: boolean; productName: string; link: string | null };
const alerts = async (who: Who = 'gazi', query = ''): Promise<{ alerts: Alert[]; total: number; unread: number; pages: number }> => ok('get', `/seller/inventory-alerts${query}`, who);
/** [type, stock] of every alert, oldest first. */
const told = async (who: Who = 'gazi') => (await alerts(who, '?limit=50')).alerts.map((a) => [a.type, a.stockQuantity]).reverse();
const stateOf = async (id: unknown) => (await Product.findById(id).select('+inventoryAlertStatus').lean())?.inventoryAlertStatus;
const stockOf = async (id: unknown) => (await Product.findById(id).lean())?.stock;
const emailsTo = (who: Who) =>
  inbox.filter((m) => m.to === `${who}@example.com`).flatMap((m) => /^Subject: ((?:Low|Sold).*)\r?$/m.exec(m.raw)?.[1].trim() ?? []);

const LOW = 'Low Stock Alert: Your Product Needs Restocking';
const OUT = 'Sold Out Alert: Your Product Is Now Out of Stock';

let mongo: MongoMemoryServer;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([User, Product, EmailJob, Notification, Order].map((m) => (m as mongoose.Model<unknown>).init()));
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
  await settle();
  await Promise.all([Product, EmailJob, Notification, Order].map((m) => (m as mongoose.Model<unknown>).deleteMany({})));
  busy = false;
  inbox.length = 0;
});

// ---------- When an alert is made ----------

describe('low stock and sold out', () => {
  it('the six scenarios: 15 → 4 → 0 → 20 → 3 → 2, and 0 → 2', async () => {
    const p = await product(15);
    await buy(p._id, 1);
    await buy(p._id, 10); // 4: an order takes 10 at most
    assert.deepEqual(await told(), [['low_stock', 4]]);
    await buy(p._id, 4); // 0
    assert.deepEqual(await told(), [['low_stock', 4], ['sold_out', 0]]);
    assert.equal(await stateOf(p._id), 'sold_out');
    await setStock(p._id, 20); // plenty: both are reset, and that is no news
    assert.equal(await stateOf(p._id), 'normal');
    assert.equal((await told()).length, 2);
    await buy(p._id, 7); // 13
    await buy(p._id, 10); // 3: a new cycle
    assert.deepEqual((await told()).slice(2), [['low_stock', 3]]);
    const last = await buy(p._id, 1); // 2: still low
    assert.equal((await told()).length, 3);
    await buy(p._id, 2); // 0
    assert.deepEqual((await told()).slice(3), [['sold_out', 0]]);
    // A cancelled order gives one back: it can be bought again, but is below the limit.
    await ok('post', `/orders/${last}/cancel`, 'rahim', { reason: 'changed_mind' });
    await settle();
    assert.equal(await stockOf(p._id), 1);
    assert.deepEqual((await told()).slice(4), [['low_stock', 1]]);
    assert.equal(await stateOf(p._id), 'low_stock');
    assert.deepEqual(emailsTo('gazi'), [LOW, OUT, LOW, OUT, LOW]);
  });

  it('exactly at the limit counts as low; one above doesn’t', async () => {
    const p = await product(8);
    await buy(p._id, 2); // 6
    assert.deepEqual(await told(), []);
    await buy(p._id, 1); // 5
    assert.deepEqual(await told(), [['low_stock', 5]]);
  });

  it('from plenty straight to nothing: only the sold-out alert', async () => {
    const p = await product(10);
    await buy(p._id, 10);
    assert.deepEqual(await told(), [['sold_out', 0]]);
    assert.deepEqual(emailsTo('gazi'), [OUT]);
  });

  it('still low, or still sold out: not told again', async () => {
    const p = await product(6);
    for (const stock of [4, 3, 5, 1, 1]) await setStock(p._id, stock);
    assert.deepEqual(await told(), [['low_stock', 4]]);
    await setStock(p._id, 0);
    await setStock(p._id, 0);
    await ok('put', `/products/${p._id}`, 'gazi', { price: 1500 });
    await sweepStockAlerts();
    await settle();
    assert.deepEqual(await told(), [['low_stock', 4], ['sold_out', 0]]);
    assert.deepEqual(emailsTo('gazi'), [LOW, OUT]);
  });

  it('the seller’s own change, and an admin’s', async () => {
    const [mine, theirs] = [await product(30), await product(30, { title: 'Apple iPhone 16' })];
    await setStock(mine._id, 2);
    await setStock(theirs._id, 0, 'admin');
    const { alerts: list } = await alerts();
    assert.deepEqual(
      list.map((a) => [a.productName, a.message]).reverse(),
      [
        ['Samsung Galaxy S25', 'Your Samsung Galaxy S25 has only 2 units remaining. Consider restocking soon.'],
        ['Apple iPhone 16', 'Your Apple iPhone 16 is now completely out of stock. Update your inventory to make it available again.'],
      ],
    );
  });

  it('an order the seller cancels', async () => {
    const p = await product(6);
    const id = await buy(p._id, 6);
    assert.deepEqual(await told(), [['sold_out', 0]]);
    await ok('post', `/seller/orders/${id}/cancel`, 'gazi', { reason: 'unavailable' });
    await settle();
    assert.equal(await stockOf(p._id), 6);
    assert.equal(await stateOf(p._id), 'normal');
    assert.equal((await told()).length, 1);
  });

  it('each product has its own limit, and 0 means only when sold out', async () => {
    const [ten, none] = [await product(20, { lowStockThreshold: 10 }), await product(11, { title: 'Novel', lowStockThreshold: 0 })];
    await buy(ten._id, 10);
    await buy(none._id, 10);
    assert.deepEqual(await told(), [['low_stock', 10]]);
    await buy(none._id, 1);
    assert.deepEqual(await told(), [['low_stock', 10], ['sold_out', 0]]);
  });

  it('a new product that starts low is no news; its first change is', async () => {
    const made = await ok('post', '/products', 'gazi', { title: 'Rare Phone', category: 'phones', price: 500, stock: 3, image: 'https://example.com/r.jpg' });
    await settle();
    await sweepStockAlerts();
    assert.deepEqual(await told(), []);
    assert.equal('inventoryAlertStatus' in made.product, false);
    await buy(made.product.id, 3);
    assert.deepEqual(await told(), [['sold_out', 0]]);
  });

  it('many orders at the same moment make one alert of each kind', async () => {
    const p = await product(10);
    const answers = await Promise.all(Array.from({ length: 12 }, () => order(p._id, 1)));
    assert.equal(answers.filter((r) => r.status === 201).length, 10);
    await settle();
    await settle();
    assert.equal(await stockOf(p._id), 0);
    const list = await told();
    assert.ok(list.filter(([type]) => type === 'low_stock').length <= 1, JSON.stringify(list));
    assert.deepEqual(list.filter(([type]) => type === 'sold_out'), [['sold_out', 0]]);
    await Promise.all(Array.from({ length: 8 }, () => checkStockAlerts([p._id])));
    assert.equal((await told()).length, list.length);
  });

  it('an order that doesn’t go through makes none', async () => {
    const p = await product(6);
    assert.equal((await order(p._id, 7)).status, 409);
    await settle();
    assert.deepEqual(await told(), []);
  });

  it('ShopSphere’s own products, and drafts, tell nobody', async () => {
    const [own, draft] = [await product(10, { seller: undefined }), await product(10, { title: 'Draft', status: 'draft' })];
    await buy(own._id, 10);
    await setStock(draft._id, 1, 'admin');
    assert.deepEqual(await told(), []);
    // Published while it is low: now it matters.
    await ok('put', `/products/${draft._id}`, 'admin', { status: 'active' });
    await settle();
    assert.deepEqual(await told(), [['low_stock', 1]]);
  });
});

// ---------- Whatever the path ----------

describe('nothing is missed, nothing comes twice', () => {
  it('a change made in the database is found by the sweep', async () => {
    const p = await product(20);
    await Product.updateOne({ _id: p._id }, { stock: 3 });
    assert.deepEqual(await told(), []);
    await Promise.all([sweepStockAlerts(), sweepStockAlerts()]);
    assert.deepEqual(await told(), [['low_stock', 3]]);
  });

  it('a crash before the seller was told: the next sweep tells them, once', async () => {
    const p = await product(20);
    await Product.updateOne(
      { _id: p._id },
      { $set: { stock: 0, inventoryAlertStatus: 'sold_out', inventoryAlert: { round: 1, due: true, stock: 0, at: new Date() } } },
    );
    await sweepStockAlerts();
    await sweepStockAlerts();
    await settle();
    assert.deepEqual(await told(), [['sold_out', 0]]);
    assert.deepEqual(emailsTo('gazi'), [OUT]);
  });

  it('products from before this feature get their state without an alert', async () => {
    const [low, out, fine] = [await product(2), await product(0), await product(50)];
    await Product.updateMany({}, { $unset: { inventoryAlertStatus: 1 } });
    assert.equal(await baselineStockAlerts(), 3);
    assert.equal(await baselineStockAlerts(), 0);
    await sweepStockAlerts();
    assert.deepEqual(await told(), []);
    assert.deepEqual([await stateOf(low._id), await stateOf(out._id), await stateOf(fine._id)], ['low_stock', 'sold_out', 'normal']);
  });

  it('“last updated” doesn’t move because an alert was made', async () => {
    const p = await product(20);
    await Product.collection.updateOne({ _id: p._id }, { $set: { stock: 1, updatedAt: new Date(0) } });
    await sweepStockAlerts();
    assert.equal((await Product.findById(p._id).lean())?.updatedAt?.getTime(), 0);
  });
});

// ---------- Emails ----------

describe('emails', () => {
  it('say which product, how many are left, and where to change it', async () => {
    const p = await product(6, { title: 'Phone <b>X</b>', sku: 'PHN-1' });
    await setStock(p._id, 1);
    const [mail] = inbox.filter((m) => m.to === 'gazi@example.com');
    for (const part of [LOW, 'Phone &lt;b&gt;X&lt;/b&gt;', 'SKU PHN-1', '1 unit', 'https://shop.example.com/seller/inventory-alerts', `https://shop.example.com/seller/products/${p._id}/edit`]) {
      assert.ok(mail.raw.includes(part), part);
    }
    const [job] = await EmailJob.find({ template: 'stockAlert' }).lean();
    assert.deepEqual([job.type, job.status, job.bulk], ['low_stock_alert', 'sent', true]);
  });

  it('one that isn’t true any more when its turn comes is dropped', async () => {
    const p = await product(6);
    busy = true;
    await setStock(p._id, 1);
    await setStock(p._id, 40);
    busy = false;
    await EmailJob.updateMany({ status: 'pending' }, { nextAttemptAt: new Date(0) });
    await settle();
    assert.deepEqual(emailsTo('gazi'), []);
    assert.equal(await EmailJob.countDocuments({ template: 'stockAlert' }), 0);
    assert.deepEqual(await told(), [['low_stock', 1]]); // the history keeps it
  });

  it('a mail server that is down doesn’t hold up the order or the notification', async () => {
    const p = await product(6);
    busy = true;
    await buy(p._id, 6);
    assert.deepEqual(await told(), [['sold_out', 0]]);
    assert.equal(await stockOf(p._id), 0);
    const job = await EmailJob.findOne({ template: 'stockAlert' }).lean();
    assert.deepEqual([job?.type, job?.status], ['sold_out_alert', 'pending']);
  });

  it('STOCK_ALERT_EMAILS=off: only on the site', async () => {
    process.env.STOCK_ALERT_EMAILS = 'off';
    try {
      const p = await product(6);
      await setStock(p._id, 0);
      assert.deepEqual(await told(), [['sold_out', 0]]);
      assert.equal(await EmailJob.countDocuments({ template: 'stockAlert' }), 0);
    } finally {
      delete process.env.STOCK_ALERT_EMAILS;
    }
  });
});

// ---------- The API ----------

describe('the seller’s alerts', () => {
  const two = async () => {
    const [low, out] = [await product(9, { sku: 'GAL-25' }), await product(9, { title: 'Apple iPhone 16' })];
    await setStock(low._id, 4);
    await setStock(out._id, 0);
    return { low, out };
  };

  it('list, filters, search, pages and one alert', async () => {
    const { low } = await two();
    const all = await alerts();
    assert.deepEqual([all.total, all.unread, all.alerts.map((a) => a.type)], [2, 2, ['sold_out', 'low_stock']]);
    const [, first] = all.alerts;
    assert.deepEqual([first.productName, first.stockQuantity, first.isRead, first.link], ['Samsung Galaxy S25', 4, false, `/seller/products/${low._id}/edit`]);
    assert.deepEqual((await alerts('gazi', '?type=sold_out')).alerts.map((a) => a.productName), ['Apple iPhone 16']);
    assert.deepEqual((await alerts('gazi', '?search=galaxy')).total, 1);
    assert.deepEqual((await alerts('gazi', '?search=.*')).total, 0);
    const page = await alerts('gazi', '?limit=1&page=2');
    assert.deepEqual([page.pages, page.alerts[0].id], [2, first.id]);
    assert.deepEqual((await ok('get', `/seller/inventory-alerts/${first.id}`, 'gazi')).alert, first);
    assert.equal((await call('get', '/seller/inventory-alerts?type=nope', 'gazi')).status, 400);
  });

  it('mark one as read, then all; other notifications stay unread', async () => {
    await two();
    await notify(ids.gazi, 'review:1', { type: 'new_review', title: 'New review', message: 'Five stars' });
    const [newest, older] = (await alerts()).alerts;
    const read = await ok('patch', `/seller/inventory-alerts/${newest.id}/read`, 'gazi');
    assert.deepEqual([read.alert.isRead, Boolean(read.alert.readAt), read.unread], [true, true, 2]);
    assert.deepEqual((await alerts('gazi', '?status=unread')).alerts.map((a) => a.id), [older.id]);
    assert.deepEqual((await alerts('gazi', '?status=read')).alerts.map((a) => a.id), [newest.id]);
    const all = await ok('patch', '/seller/inventory-alerts/read-all', 'gazi');
    assert.deepEqual([all.updated, all.unread, (await alerts()).unread], [1, 1, 0]);
    assert.equal((await ok('get', '/notifications/unread-count', 'gazi')).unread, 1);
  });

  it('summary and the products that need restocking, as they are now', async () => {
    const { low, out } = await two();
    await product(100, { title: 'Plenty' });
    await product(0, { title: 'Archived', status: 'archived' });
    await product(0, { title: 'Somebody else’s', seller: ids.other });
    assert.deepEqual((await ok('get', '/seller/inventory-alerts/summary', 'gazi')).summary, { lowStock: 1, soldOut: 1, needRestocking: 2, products: 3, unread: 2 });
    const list = await ok('get', '/seller/inventory-alerts/products', 'gazi');
    assert.deepEqual(
      list.products.map((p: Record<string, unknown>) => [p.id, p.sku, p.stock, p.lowStockThreshold, p.alertType]),
      [[String(out._id), '', 0, 5, 'sold_out'], [String(low._id), 'GAL-25', 4, 5, 'low_stock']],
    );
    assert.deepEqual((await ok('get', '/seller/inventory-alerts/products?search=gal-25', 'gazi')).total, 1);
    assert.deepEqual((await ok('get', '/seller/inventory-alerts/products?type=low_stock', 'gazi')).products[0].id, String(low._id));
    await setStock(low._id, 40);
    assert.equal((await ok('get', '/seller/inventory-alerts/products?type=low_stock', 'gazi')).total, 0);
    // The product list and the shop overview use the product's own limit too.
    await Product.updateOne({ _id: low._id }, { lowStockThreshold: 50 });
    assert.equal((await ok('get', '/seller/products?stock=low_stock', 'gazi')).total, 1);
    assert.equal((await ok('get', '/seller/products?stock=in_stock', 'gazi')).total, 1);
    assert.equal((await ok('get', '/seller/overview', 'gazi')).stats.lowStock, 1);
  });

  it('keeps the name of a deleted product, without a link', async () => {
    const { low } = await two();
    await ok('delete', `/products/${low._id}`, 'gazi');
    const gone = (await alerts('gazi', '?type=low_stock')).alerts[0];
    assert.deepEqual([gone.productName, gone.link], ['Samsung Galaxy S25', null]);
  });

  it('another seller sees, reads and changes nothing of it', async () => {
    const { low } = await two();
    const [alert] = (await alerts()).alerts;
    assert.equal((await alerts('other')).total, 0);
    assert.equal((await ok('get', '/seller/inventory-alerts/products', 'other')).total, 0);
    for (const [method, url, body] of [
      ['get', `/seller/inventory-alerts/${alert.id}`],
      ['patch', `/seller/inventory-alerts/${alert.id}/read`],
      ['patch', `/seller/products/${low._id}/low-stock-threshold`, { lowStockThreshold: 1 }],
      ['get', '/seller/inventory-alerts/nope'],
    ] as [Method, string, object?][]) {
      assert.equal((await call(method, url, 'other').send(body)).status, 404, url);
    }
    await ok('patch', '/seller/inventory-alerts/read-all', 'other');
    assert.equal((await alerts()).unread, 2);
    assert.equal((await Product.findById(low._id).lean())?.lowStockThreshold, 5);
  });

  it('only for signed-in sellers', async () => {
    for (const [method, url] of [
      ['get', '/seller/inventory-alerts'],
      ['get', '/seller/inventory-alerts/summary'],
      ['get', '/seller/inventory-alerts/products'],
      ['patch', '/seller/inventory-alerts/read-all'],
      ['patch', `/seller/products/${new mongoose.Types.ObjectId()}/low-stock-threshold`],
    ] as [Method, string][]) {
      assert.equal((await call(method, url)).status, 401, url);
      assert.equal((await call(method, url, 'rahim')).status, 403, url);
      assert.equal((await call(method, url, 'admin')).status, 403, url);
    }
  });

  it('another notification isn’t an inventory alert', async () => {
    await notify(ids.gazi, 'review:2', { type: 'new_review', title: 'New review', message: 'Five stars' });
    const id = String((await Notification.findOne({ type: 'new_review' }).lean())?._id);
    assert.equal((await call('get', `/seller/inventory-alerts/${id}`, 'gazi')).status, 404);
    assert.equal((await call('patch', `/seller/inventory-alerts/${id}/read`, 'gazi')).status, 404);
  });
});

describe('the low stock limit', () => {
  const setLimit = (id: unknown, body: object, who: Who = 'gazi') => call('patch', `/seller/products/${id}/low-stock-threshold`, who).send(body);

  it('is saved, and counts at once', async () => {
    const p = await product(8);
    const res = await setLimit(p._id, { lowStockThreshold: 10 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.product, { id: String(p._id), title: 'Samsung Galaxy S25', stock: 8, lowStockThreshold: 10, alertStatus: 'low_stock' });
    await settle();
    assert.deepEqual(await told(), [['low_stock', 8]]);
    // Lower again: not low any more. Then the next time is a new alert.
    assert.equal((await setLimit(p._id, { lowStockThreshold: 5 })).body.product.alertStatus, 'normal');
    await settle();
    await buy(p._id, 4);
    assert.deepEqual(await told(), [['low_stock', 8], ['low_stock', 4]]);
  });

  it('refuses anything but a whole number from 0 to 10000', async () => {
    const p = await product(8);
    for (const lowStockThreshold of [-1, 1.5, 10_001, 'many', null, { $gt: 0 }, undefined]) {
      const res = await setLimit(p._id, { lowStockThreshold });
      assert.deepEqual([res.status, res.body.code], [400, 'VALIDATION_ERROR'], String(lowStockThreshold));
    }
    assert.equal((await setLimit(p._id, { lowStockThreshold: 3, stock: 999 })).status, 400);
    assert.deepEqual([await stockOf(p._id), (await Product.findById(p._id).lean())?.lowStockThreshold], [8, 5]);
  });

  it('not before the shop is approved, and not too often', async () => {
    const p = await product(8, { seller: ids.pending });
    const res = await setLimit(p._id, { lowStockThreshold: 3 }, 'pending');
    assert.deepEqual([res.status, res.body.code], [403, 'SELLER_NOT_APPROVED']);
    const mine = await product(8, { seller: ids.other });
    const answers = await Promise.all(Array.from({ length: 45 }, () => setLimit(mine._id, { lowStockThreshold: 3 }, 'other')));
    assert.ok(answers.some((r) => r.status === 429));
  });
});
