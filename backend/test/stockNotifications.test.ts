// "Notify me when available" (docs/STOCK_NOTIFICATIONS.md): subscribing as a customer and as a guest, the
// automatic email when stock goes from 0 to something, failed deliveries, cancelling, privacy.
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

/** busy: "try later" (tried again). refuse: addresses the server says a final no to. */
let busy = false;
/** A slow mail server: it answers once this is done. */
let hold: Promise<void> | null = null;
const refuse = new Set<string>();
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
        const answer = refuse.has(to) ? `550 5.1.1 <${to}> no such user\r\n` : busy ? '451 4.3.0 try later\r\n' : '250 ok\r\n';
        if (hold) void hold.then(() => socket.write(answer));
        else socket.write(answer);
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
  STOCK_NOTIFICATION_RATE_LIMIT: MANY,
});
for (const name of ['EMAIL_SECURE', 'JWT_SECRET', 'RATE_LIMIT_STORE', 'EMAIL_WORKER']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Order } = await import('../src/models/Order.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { default: Notification } = await import('../src/models/Notification.ts');
const { default: StockNotification } = await import('../src/models/StockNotification.ts');
const { processEmailQueue, queueEmail, retryEmailJob } = await import('../src/services/emailService.ts');
const { MAX_WAITING, announceRestock, sweepRestocks } = await import('../src/services/stockNotifications.ts');
const { collectAccountData } = await import('../src/services/accountData.ts');

const PASSWORD = 'Secret123';
type Who = 'rahim' | 'karim' | 'gazi' | 'admin';
const tokens = {} as Record<Who, string>;
const ids = {} as Record<Who, mongoose.Types.ObjectId>;
const address = { fullName: 'Rahim Ahmed', phone: '+8801712345678', street: 'House 12, Road 5', city: 'Dhaka', state: 'Dhaka', postalCode: '1212', country: 'Bangladesh', isDefault: true };
const people: Record<Who, Record<string, unknown>> = {
  rahim: { name: 'Rahim Ahmed', addresses: [address] },
  karim: { name: 'Karim Uddin', addresses: [address] },
  gazi: { name: 'Gazi Seller', phone: '01711111111', role: 'seller', seller: { shopName: 'Gadget House', slug: 'gadget-house', businessType: 'individual', status: 'approved', appliedAt: new Date() } },
  admin: { name: 'Admin User', role: 'admin' },
};

type Method = 'get' | 'post' | 'put' | 'delete';
const call = (method: Method, url: string, who?: Who) => {
  const req = request(app)[method](`/api/v1${url}`);
  return who ? req.set('Authorization', `Bearer ${tokens[who]}`) : req;
};
const subscribe = (productId: unknown, { who, email }: { who?: Who; email?: string } = {}) =>
  call('post', '/stock-notifications/subscribe', who).send({ productId: String(productId), ...(email && { email }) });
const mine = async (who: Who, query = '') => (await call('get', `/stock-notifications/my-subscriptions${query}`, who)).body;

const product = (extra: Record<string, unknown> = {}) =>
  Product.create({ title: 'Wireless Headphones', brand: 'Generic', category: 'phones', price: 1200, stock: 0, image: 'https://example.com/p.jpg', ...extra });

/** Through the real product form's endpoint. Waits for what it started in the background, and the emails. */
const setStock = async (id: unknown, stock: number, who: Who = 'admin', extra: Record<string, unknown> = {}) => {
  const res = await call('put', `/products/${id}`, who).send({ stock, ...extra });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  await settle();
  return res;
};
const settle = async () => {
  await new Promise((r) => setTimeout(r, 120));
  await processEmailQueue();
};
const sentTo = () => inbox.filter((m) => m.raw.includes('Good News! Your Product Is Back in Stock')).map((m) => m.to).sort();
const statuses = async (filter: Record<string, unknown> = {}) => (await StockNotification.find(filter).sort({ _id: 1 }).lean()).map((s) => s.status);
const dueNow = () => EmailJob.updateMany({ status: 'pending' }, { nextAttemptAt: new Date(0) });

let mongo: MongoMemoryServer;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([User, Product, EmailJob, StockNotification, Notification, Order].map((m) => (m as mongoose.Model<unknown>).init()));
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
  await mongoose.disconnect();
  await mongo.stop();
  smtp.close();
});
beforeEach(async () => {
  await settle();
  await Promise.all([Product, EmailJob, StockNotification, Notification, Order].map((m) => (m as mongoose.Model<unknown>).deleteMany({})));
  busy = false;
  refuse.clear();
  inbox.length = 0;
});

// ---------- Subscribing ----------

describe('subscribing', () => {
  it('a signed-in customer, with the address of the account', async () => {
    const p = await product();
    const res = await subscribe(p._id, { who: 'rahim' });
    assert.equal(res.status, 201);
    assert.deepEqual(res.body, { success: true, message: 'You’re on the list! We’ll notify you as soon as this product is back in stock.', alreadySubscribed: false, alertsOff: false });
    const [doc] = await StockNotification.find().lean();
    assert.deepEqual([doc.email, String(doc.user), doc.status, doc.notifiedAt, doc.productTitle], ['rahim@example.com', String(ids.rahim), 'pending', null, 'Wireless Headphones']);
  });

  it('an address sent by a signed-in customer is ignored', async () => {
    const p = await product();
    await subscribe(p._id, { who: 'rahim', email: 'someone.else@example.com' });
    assert.equal((await StockNotification.findOne().lean())?.email, 'rahim@example.com');
  });

  it('a guest, without an account being made', async () => {
    const p = await product();
    const users = await User.countDocuments();
    const res = await subscribe(p._id, { email: '  Guest@Example.COM ' });
    assert.equal(res.status, 201);
    const doc = await StockNotification.findOne().lean();
    assert.deepEqual([doc?.email, doc?.user], ['guest@example.com', null]);
    assert.equal(await User.countDocuments(), users);
  });

  it('refuses addresses that aren’t valid', async () => {
    const p = await product();
    for (const email of ['nope', 'a@b', 'a b@example.com', '@example.com', `${'x'.repeat(250)}@example.com`]) {
      const res = await subscribe(p._id, { email });
      assert.deepEqual([res.status, res.body.code, Boolean(res.body.errors.email)], [400, 'VALIDATION_ERROR', true], email);
    }
    const none = await subscribe(p._id);
    assert.deepEqual([none.status, none.body.errors], [400, { email: 'Email is required' }]);
    const operator = await call('post', '/stock-notifications/subscribe').send({ productId: String(p._id), email: { $ne: '' } });
    assert.equal(operator.status, 400);
    assert.equal(await StockNotification.countDocuments(), 0);
  });

  it('refuses products that don’t exist, aren’t sold, or are in stock', async () => {
    const guest = { email: 'guest@example.com' };
    const cases: [unknown, number, string][] = [
      ['123', 400, 'INVALID_PRODUCT_ID'],
      [new mongoose.Types.ObjectId(), 404, 'PRODUCT_NOT_FOUND'],
      [(await product({ status: 'draft' }))._id, 404, 'PRODUCT_NOT_FOUND'],
      [(await product({ availability: 'discontinued' }))._id, 409, 'PRODUCT_UNAVAILABLE'],
      [(await product({ stock: 3 }))._id, 409, 'PRODUCT_IN_STOCK'],
    ];
    for (const [id, status, code] of cases) {
      const res = await subscribe(id, guest);
      assert.deepEqual([res.status, res.body.code], [status, code]);
    }
    assert.equal(await StockNotification.countDocuments(), 0);
  });

  it('once per product and address, also for many requests at the same moment', async () => {
    const p = await product();
    const all = await Promise.all(Array.from({ length: 8 }, () => subscribe(p._id, { who: 'rahim' })));
    assert.ok(all.every((r) => r.status < 300));
    assert.equal(all.filter((r) => r.body.alreadySubscribed === false).length, 1);
    assert.equal(await StockNotification.countDocuments(), 1);
    const again = await subscribe(p._id, { who: 'rahim' });
    assert.deepEqual([again.status, again.body.alreadySubscribed], [200, true]);
  });

  it('a guest isn’t told whether the address was on the list', async () => {
    const p = await product();
    const first = await subscribe(p._id, { email: 'guest@example.com' });
    const second = await subscribe(p._id, { email: 'GUEST@example.com' });
    assert.deepEqual([second.status, second.body], [first.status, first.body]);
    assert.equal(await StockNotification.countDocuments(), 1);
  });

  it('a request made as a guest joins the account with that address', async () => {
    const p = await product();
    await subscribe(p._id, { email: 'rahim@example.com' });
    assert.equal((await mine('rahim')).total, 0);
    await subscribe(p._id, { who: 'rahim' });
    assert.deepEqual([(await mine('rahim')).total, await StockNotification.countDocuments()], [1, 1]);
  });

  it('a limited number of products per address', async () => {
    const p = await product();
    await StockNotification.insertMany(Array.from({ length: MAX_WAITING }, () => ({ product: new mongoose.Types.ObjectId(), email: 'guest@example.com', productTitle: 'x' })));
    const res = await subscribe(p._id, { email: 'guest@example.com' });
    assert.deepEqual([res.status, res.body.code], [409, 'STOCK_NOTIFICATION_LIMIT']);
  });

  it('is rate limited', async () => {
    const p = await product();
    process.env.STOCK_NOTIFICATION_RATE_LIMIT = '1';
    try {
      const res = await subscribe(p._id, { email: 'guest@example.com' });
      const next = res.status === 429 ? res : await subscribe(p._id, { email: 'guest2@example.com' });
      assert.deepEqual([next.status, next.body.code], [429, 'RATE_LIMITED']);
    } finally {
      process.env.STOCK_NOTIFICATION_RATE_LIMIT = MANY;
    }
  });
});

// ---------- Back in stock ----------

describe('back in stock', () => {
  it('0 → 10: everyone waiting is emailed and marked, customers and guests', async () => {
    const p = await product({ title: 'Earbuds <Pro> & Case' });
    const other = await product();
    await subscribe(p._id, { who: 'rahim' });
    await subscribe(p._id, { who: 'karim' });
    for (let i = 0; i < 25; i++) await subscribe(p._id, { email: `guest${i}@example.com` });
    await subscribe(other._id, { email: 'other@example.com' });

    await setStock(p._id, 10);
    assert.equal(sentTo().length, 27);
    assert.equal(new Set(sentTo()).size, 27);
    const docs = await StockNotification.find({ product: p._id }).lean();
    assert.ok(docs.every((d) => d.status === 'notified' && d.notifiedAt instanceof Date));
    assert.deepEqual(await statuses({ product: other._id }), ['pending']);

    const mail = inbox.find((m) => m.to === 'rahim@example.com')!.raw;
    for (const text of [
      'Subject: Good News! Your Product Is Back in Stock',
      'Hello Rahim,',
      'Great news! The product you were waiting for is now available.',
      'Earbuds &lt;Pro&gt; &amp; Case',
      'This product is currently back in stock. You can now visit our store and place your order.',
      `https://shop.example.com/product/${p._id}`,
      'Shop Now',
      'https://example.com/p.jpg',
      'Thank you for shopping with ShopSphere!',
    ]) {
      assert.ok(mail.includes(text), text);
    }
    // Nobody's address is in somebody else's email.
    assert.ok(!mail.includes('karim@example.com') && !mail.includes('guest1@example.com'));

    const inApp = await Notification.find({ type: 'back_in_stock' }).lean();
    assert.deepEqual(inApp.map((n) => String(n.user)).sort(), [String(ids.rahim), String(ids.karim)].sort());
    assert.equal(inApp[0].link, `/product/${p._id}`);
  });

  it('a seller’s own stock update counts too', async () => {
    const p = await product({ seller: ids.gazi });
    await subscribe(p._id, { email: 'guest@example.com' });
    await setStock(p._id, 4, 'gazi');
    assert.deepEqual(sentTo(), ['guest@example.com']);
  });

  it('nothing for 5 → 20, 0 → 0, or other changes to a sold-out product', async () => {
    const p = await product();
    await subscribe(p._id, { email: 'guest@example.com' });
    await setStock(p._id, 0);
    await setStock(p._id, 0, 'admin', { price: 900 });
    assert.deepEqual([sentTo(), await EmailJob.countDocuments()], [[], 0]);
    await setStock(p._id, 5);
    assert.equal(sentTo().length, 1);
    await setStock(p._id, 20);
    await settle();
    assert.equal(sentTo().length, 1);
  });

  it('waits until the product is on sale as well', async () => {
    const p = await product();
    await subscribe(p._id, { email: 'guest@example.com' });
    await setStock(p._id, 0, 'admin', { status: 'draft' });
    await setStock(p._id, 10);
    assert.equal(sentTo().length, 0);
    await setStock(p._id, 10, 'admin', { status: 'active' });
    assert.equal(sentTo().length, 1);
  });

  it('several restock signals at once send one email each', async () => {
    const p = await product();
    for (let i = 0; i < 5; i++) await subscribe(p._id, { email: `guest${i}@example.com` });
    await Product.updateOne({ _id: p._id }, { stock: 3 });
    await Promise.all([announceRestock([p._id]), announceRestock([p._id, p._id]), sweepRestocks(), sweepRestocks()]);
    await settle();
    await announceRestock([p._id]);
    await settle();
    assert.equal(sentTo().length, 5);
    assert.equal(await EmailJob.countDocuments(), 5);
  });

  it('the product update answers without waiting for the mail server', async () => {
    const p = await product();
    await subscribe(p._id, { email: 'guest@example.com' });
    let letGo = () => {};
    hold = new Promise((r) => (letGo = r));
    const res = await call('put', `/products/${p._id}`, 'admin').send({ stock: 5 });
    assert.equal(res.status, 200);
    assert.equal(inbox.length, 0);
    hold = null;
    letGo();
    await settle();
    assert.equal(sentTo().length, 1);
  });

  it('a cancelled order that gives the last one back', async () => {
    const p = await product({ stock: 1 });
    const addressId = String(((await User.findById(ids.rahim).lean()) as unknown as { addresses: { _id: unknown }[] }).addresses[0]._id);
    const order = await call('post', '/orders', 'rahim').send({ items: [{ productId: String(p._id), quantity: 1 }], addressId, paymentMethod: 'cod' });
    assert.equal(order.status, 201, JSON.stringify(order.body));
    assert.equal((await Product.findById(p._id).lean())?.stock, 0);
    assert.equal((await subscribe(p._id, { email: 'guest@example.com' })).status, 201);
    const orderId = String((await Order.findOne().lean())!._id);
    const cancelled = await call('post', `/orders/${orderId}/cancel`, 'rahim').send({ reason: 'changed_mind' });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    await settle();
    assert.equal((await Product.findById(p._id).lean())?.stock, 1);
    assert.deepEqual(sentTo(), ['guest@example.com']);
  });

  it('the regular check finds a product that came back without a signal', async () => {
    const p = await product();
    await subscribe(p._id, { email: 'guest@example.com' });
    assert.equal(await sweepRestocks(), 0);
    await Product.collection.updateOne({ _id: p._id }, { $set: { stock: 7 } });
    assert.equal(await sweepRestocks(), 1);
    await settle();
    assert.equal(await sweepRestocks(), 0);
    assert.equal(sentTo().length, 1);
  });

  it('sold out again: past subscribers aren’t told again, new ones are at the next restock', async () => {
    const p = await product();
    await subscribe(p._id, { who: 'rahim' });
    await setStock(p._id, 5);
    await setStock(p._id, 0);
    await subscribe(p._id, { email: 'new@example.com' });
    await setStock(p._id, 8);
    assert.deepEqual(sentTo(), ['new@example.com', 'rahim@example.com']);
    // Asking again works, and is a new request.
    await setStock(p._id, 0);
    assert.deepEqual((await subscribe(p._id, { who: 'rahim' })).body.alreadySubscribed, false);
    await setStock(p._id, 2);
    assert.deepEqual(sentTo(), ['new@example.com', 'rahim@example.com', 'rahim@example.com']);
    assert.deepEqual(await statuses(), ['notified', 'notified', 'notified']);
  });

  it('sold out again before the emails were sent: they wait for the next restock', async () => {
    const p = await product();
    await subscribe(p._id, { email: 'guest@example.com' });
    busy = true;
    await setStock(p._id, 1);
    busy = false;
    await setStock(p._id, 0);
    await dueNow();
    await settle();
    assert.deepEqual([sentTo(), await statuses(), await EmailJob.countDocuments()], [[], ['pending'], 0]);
    await setStock(p._id, 3);
    assert.deepEqual([sentTo(), await statuses()], [['guest@example.com'], ['notified']]);
  });

  it('other emails go first', async () => {
    const p = await product();
    busy = true;
    for (let i = 0; i < 3; i++) await subscribe(p._id, { email: `guest${i}@example.com` });
    await setStock(p._id, 5);
    await queueEmail({ key: 'welcome:x', to: 'fresh@example.com', template: 'welcome', data: { name: 'Fresh' } });
    await settle();
    busy = false;
    await dueNow();
    await settle();
    assert.equal(inbox[0].to, 'fresh@example.com');
    assert.equal(inbox.length, 4);
  });
});

// ---------- Failed emails ----------

describe('when an email can’t be delivered', () => {
  it('a temporary problem: still waiting, then notified after a later try', async () => {
    const p = await product();
    await subscribe(p._id, { email: 'guest@example.com' });
    busy = true;
    await setStock(p._id, 5);
    assert.deepEqual(await statuses(), ['pending']);
    const job = await EmailJob.findOne().lean();
    assert.deepEqual([job?.status, job?.attempts, job?.type], ['pending', 1, 'back_in_stock']);
    busy = false;
    await dueNow();
    await settle();
    assert.deepEqual([sentTo(), await statuses()], [['guest@example.com'], ['notified']]);
  });

  it('a final no: not marked as notified, logged, not repeated, and tried at the next restock', async () => {
    const p = await product();
    await subscribe(p._id, { email: 'gone@example.com' });
    await subscribe(p._id, { email: 'fine@example.com' });
    refuse.add('gone@example.com');
    await setStock(p._id, 5);
    assert.deepEqual(sentTo(), ['fine@example.com']);
    assert.deepEqual(await statuses(), ['pending', 'notified']);
    const failed = await StockNotification.findOne({ email: 'gone@example.com' }).lean();
    assert.ok(failed?.failedAt && failed.lastError.includes('no such user'));
    assert.ok(!failed?.lastError.includes('gone@example.com'));
    assert.equal((await EmailJob.findOne({ to: 'gone@example.com' }).lean())?.status, 'failed');
    // Neither the regular check nor 5 → 20 repeats it.
    assert.equal(await sweepRestocks(), 0);
    await setStock(p._id, 20);
    assert.equal(await EmailJob.countDocuments(), 2);
    refuse.clear();
    await setStock(p._id, 0);
    await setStock(p._id, 3);
    assert.deepEqual([sentTo(), await statuses()], [['fine@example.com', 'gone@example.com'], ['notified', 'notified']]);
  });

  it('an admin can send a failed one again; it is never sent twice', async () => {
    const p = await product();
    await subscribe(p._id, { email: 'gone@example.com' });
    refuse.add('gone@example.com');
    await setStock(p._id, 5);
    refuse.clear();
    const job = (await EmailJob.findOne().lean())!;
    assert.deepEqual(await retryEmailJob(job._id), { ok: true });
    await settle();
    assert.deepEqual([sentTo(), await statuses()], [['gone@example.com'], ['notified']]);
    await EmailJob.updateOne({ _id: job._id }, { status: 'failed', data: { subscription: String((await StockNotification.findOne().lean())!._id), round: 1, productId: String(p._id), name: '', title: 'x', image: '' } });
    await retryEmailJob(job._id);
    await settle();
    assert.equal(sentTo().length, 1);
  });
});

// ---------- The customer's list ----------

describe('my subscriptions', () => {
  it('only the customer’s own, newest first, in pages, with the product as it is now', async () => {
    for (const title of ['One', 'Two', 'Three']) await subscribe((await product({ title }))._id, { who: 'rahim' });
    await subscribe((await product({ title: 'Karim’s' }))._id, { who: 'karim' });
    const first = await mine('rahim', '?limit=2');
    assert.deepEqual([first.total, first.page, first.pages], [3, 1, 2]);
    assert.deepEqual(first.subscriptions.map((s: { product: { title: string } }) => s.product.title), ['Three', 'Two']);
    const [item] = first.subscriptions;
    assert.deepEqual(Object.keys(item).sort(), ['createdAt', 'id', 'notifiedAt', 'product', 'status']);
    assert.deepEqual({ ...item.product, id: 'x' }, { id: 'x', title: 'Three', brand: 'Generic', image: 'https://example.com/p.jpg', price: 1200, status: 'out_of_stock' });
    assert.ok(!JSON.stringify(first).includes('@'));
    await setStock(item.product.id, 5);
    const [now] = (await mine('rahim')).subscriptions;
    assert.deepEqual([now.status, now.product.status, Boolean(now.notifiedAt)], ['notified', 'available', true]);
  });

  it('needs an account', async () => {
    assert.equal((await call('get', '/stock-notifications/my-subscriptions')).status, 401);
    assert.equal((await call('delete', `/stock-notifications/${new mongoose.Types.ObjectId()}`)).status, 401);
  });

  it('cancels a waiting one: no email after that, and it can be asked for again', async () => {
    const p = await product();
    await subscribe(p._id, { who: 'rahim' });
    const id = (await mine('rahim')).subscriptions[0].id;
    const res = await call('delete', `/stock-notifications/${id}`, 'rahim');
    assert.deepEqual([res.status, res.body.subscription.status], [200, 'cancelled']);
    assert.equal((await call('delete', `/stock-notifications/${id}`, 'rahim')).status, 409);
    await setStock(p._id, 5);
    assert.deepEqual(sentTo(), []);
    await setStock(p._id, 0);
    assert.equal((await subscribe(p._id, { who: 'rahim' })).status, 201);
  });

  it('cancelled while its email was in the queue: the email is dropped', async () => {
    const p = await product();
    await subscribe(p._id, { who: 'rahim' });
    busy = true;
    await setStock(p._id, 5);
    const id = (await mine('rahim')).subscriptions[0].id;
    assert.equal((await call('delete', `/stock-notifications/${id}`, 'rahim')).status, 200);
    busy = false;
    await dueNow();
    await settle();
    assert.deepEqual([sentTo(), await statuses()], [[], ['cancelled']]);
  });

  it('somebody else’s is answered like one that doesn’t exist', async () => {
    const p = await product();
    await subscribe(p._id, { who: 'rahim' });
    const id = (await mine('rahim')).subscriptions[0].id;
    const theirs = await call('delete', `/stock-notifications/${id}`, 'karim');
    const none = await call('delete', `/stock-notifications/${new mongoose.Types.ObjectId()}`, 'karim');
    assert.deepEqual([theirs.status, theirs.body], [404, none.body]);
    assert.equal((await call('delete', `/stock-notifications/${id}`, 'admin')).status, 404);
    assert.equal((await call('delete', '/stock-notifications/nope', 'karim')).status, 404);
    assert.deepEqual(await statuses(), ['pending']);
  });

  it('a deleted product: cancelled, and still listed by name', async () => {
    const p = await product();
    await subscribe(p._id, { who: 'rahim' });
    assert.equal((await call('delete', `/products/${p._id}`, 'admin')).status, 200);
    const [item] = (await mine('rahim')).subscriptions;
    assert.deepEqual([item.status, item.product.id, item.product.title, item.product.price, item.product.status], ['cancelled', null, 'Wireless Headphones', null, 'unavailable']);
  });

  it('is part of the account’s data download', async () => {
    const p = await product();
    await subscribe(p._id, { who: 'rahim' });
    const data = await collectAccountData(ids.rahim, 'json');
    assert.deepEqual(data?.shoppingActivity.stockNotifications.map((s) => [s.product, s.status]), [['Wireless Headphones', 'pending']]);
  });
});
