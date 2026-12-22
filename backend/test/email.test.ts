// Email tests: the queue (delivery, retries, duplicates), and the welcome, order, payment and
// security emails that the API sends through it; the admins' email log and the separate worker.
//
//   npm test
//
// The real mailer talks to a small fake SMTP server on this machine, so nothing leaves it.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import net from 'node:net';
import { after, before, beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

// ---------- Fake SMTP server ----------

type Mode = 'ok' | 'down' | 'reject' | 'busy' | 'login';
let mode: Mode = 'ok';
interface Received {
  to: string;
  subject: string;
  raw: string;
  body: string;
}
const inbox: Received[] = [];

const decodeQp = (s: string) =>
  Buffer.from(
    s.replace(/=\r\n/g, '').replace(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))),
    'latin1',
  ).toString('utf8');
const decodeHeader = (s: string) =>
  s
    .replace(/\?=\s+=\?/g, '?==?')
    .replace(/=\?UTF-8\?([QB])\?([^?]*)\?=/gi, (_, kind: string, text: string) =>
      kind.toUpperCase() === 'B' ? Buffer.from(text, 'base64').toString('utf8') : decodeQp(text.replace(/_/g, ' ')),
    );

const smtp = net.createServer((socket) => {
  socket.on('error', () => {});
  if (mode === 'down') return void socket.destroy();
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
        const subject = /^Subject: ([\s\S]*?)\r\n(?=\S)/m.exec(part)?.[1] ?? '';
        inbox.push({ to, subject: decodeHeader(subject.replace(/\r\n/g, '')), raw: part, body: decodeQp(part) });
        socket.write('250 queued\r\n');
      } else if (/^EHLO/i.test(part)) socket.write('250-fake\r\n250 AUTH PLAIN\r\n');
      else if (/^AUTH/i.test(part)) socket.write(mode === 'login' ? '535 5.7.8 Bad login\r\n' : '235 ok\r\n');
      else if (/^RCPT/i.test(part)) {
        to = /<(.*)>/.exec(part)?.[1] ?? '';
        socket.write(mode === 'reject' ? `550 5.1.1 <${to}> no such user\r\n` : mode === 'busy' ? '451 4.3.0 try later\r\n' : '250 ok\r\n');
      } else if (/^DATA/i.test(part)) {
        inData = true;
        socket.write('354 go\r\n');
      } else socket.write('250 ok\r\n');
    }
  });
});
await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));

// ---------- Setup ----------

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
process.env.CLIENT_URL = 'https://shop.example.com';
Object.assign(process.env, {
  EMAIL_HOST: '127.0.0.1',
  EMAIL_PORT: String((smtp.address() as net.AddressInfo).port),
  EMAIL_USER: 'shop@example.com',
  EMAIL_PASS: 'smtp-secret',
  EMAIL_FROM: 'ShopSphere <shop@example.com>',
  EMAIL_REQUIRE_TLS: 'false',
});
for (const name of ['LOGIN_RATE_LIMIT', 'REGISTER_RATE_LIMIT', 'OTP_VERIFY_RATE_LIMIT']) process.env[name] = '100000';
for (const name of ['EMAIL_SECURE', 'SUPPORT_EMAIL', 'SUPPORT_PHONE', 'JWT_SECRET']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Order } = await import('../src/models/Order.ts');
const { default: Product } = await import('../src/models/Product.js');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { MAX_EMAIL_ATTEMPTS, processEmailQueue, queueEmail, startEmailWorker } = await import('../src/services/emailService.ts');
const { queueMissedOrderEmails, queueOrderEmails } = await import('../src/services/orderNotifications.ts');
const { renderEmail } = await import('../src/views/emails/index.ts');

const EMAIL = 'shopper@example.com';
const PASSWORD = 'Secret123';

const signIn = async (email: string, role = 'customer') => {
  const user = await User.create({
    name: 'Rahim Ahmed',
    email,
    password: PASSWORD,
    role,
    isEmailVerified: true,
    addresses: [
      { fullName: 'Rahim Ahmed', phone: '+8801712345678', street: 'House 12, Road 5', city: 'Dhaka', state: 'Dhaka', postalCode: '1212', country: 'Bangladesh', isDefault: true },
    ],
  });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { user, token: res.body.data.accessToken as string, addressId: String((user.addresses as unknown as { _id: unknown }[])[0]._id) };
};
type Session = Awaited<ReturnType<typeof signIn>>;

let customer: Session;
let admin: Session;
let productId: string;

const place = (extra: Record<string, unknown> = {}, quantity = 2) =>
  request(app)
    .post('/api/v1/orders')
    .set('Authorization', `Bearer ${customer.token}`)
    .send({ items: [{ productId, quantity }], addressId: customer.addressId, paymentMethod: 'cod', ...extra });
const setStatus = (id: string, body: Record<string, unknown>, token = admin.token) =>
  request(app).patch(`/api/v1/orders/${id}/status`).set('Authorization', `Bearer ${token}`).send(body);

/** Waits for the background work of the last request, then for the queue. */
const settle = async () => {
  for (let i = 0; i < 200; i++) {
    if (!(await Order.exists({ 'pendingEmails.0': { $exists: true } }))) break;
    await new Promise((r) => setTimeout(r, 10));
  }
  await processEmailQueue();
};
const dueNow = () => EmailJob.updateMany({ status: 'pending' }, { nextAttemptAt: new Date(0) });
const queueWelcome = (key = 'welcome:1', to = EMAIL) => queueEmail({ key, to, template: 'welcome', data: { name: 'Rahim' } });

let mongo: MongoMemoryServer;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([User.init(), Order.init(), Product.init(), EmailJob.init()]);
});
after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
  smtp.close();
});
beforeEach(async () => {
  await settle();
  await Promise.all([User, Order, Product, EmailJob].map((m) => (m as mongoose.Model<unknown>).deleteMany({})));
  mode = 'ok';
  inbox.length = 0;
  customer = await signIn(EMAIL);
  admin = await signIn('admin@example.com', 'admin');
  // Both sign-ins are from a new device. Those emails are tested in devices.test.ts: out of the way here.
  while ((await EmailJob.countDocuments({ status: 'sent' })) < 2) await new Promise((r) => setTimeout(r, 10));
  await EmailJob.deleteMany({});
  inbox.length = 0;
  // Straight into the collection: only the fields an order reads matter here.
  const { insertedId } = await Product.collection.insertOne({
    title: 'Phone <script>alert(1)</script>',
    brand: 'Acme',
    image: 'https://images.unsplash.com/photo-1?w=900',
    price: 1500,
    stock: 10,
    sold: 0,
  });
  productId = String(insertedId);
});

// ---------- Tests ----------

describe('email queue', () => {
  it('delivers through SMTP with HTML, plain text and the support details', async () => {
    assert.equal(await queueWelcome(), true);
    await processEmailQueue();
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].to, EMAIL);
    assert.equal(inbox[0].subject, 'Welcome to ShopSphere – Happy Shopping!');
    assert.match(inbox[0].raw, /text\/plain/);
    assert.match(inbox[0].raw, /text\/html/);
    assert.match(inbox[0].body, /https:\/\/shop\.example\.com\/shop/);
    assert.match(inbox[0].body, /support@shopsphere\.com\.bd/);

    const job = await EmailJob.findOne().lean();
    assert.equal(job?.status, 'sent');
    assert.ok(job?.sentAt);
    assert.equal(job?.data, undefined, 'the contents are not kept');
  });

  it('never sends the same thing twice', async () => {
    await Promise.all([queueWelcome(), queueWelcome(), queueWelcome()]);
    await processEmailQueue();
    await queueWelcome();
    await Promise.all([processEmailQueue(), processEmailQueue()]);
    assert.equal(inbox.length, 1);
    assert.equal(await EmailJob.countDocuments(), 1);
  });

  it('refuses an address that is not valid', async () => {
    for (const to of ['', 'nobody', 'a@b', 'x@example.com\r\nBcc: y@example.com']) assert.equal(await queueWelcome('k', to), false);
    assert.equal(await EmailJob.countDocuments(), 0);
  });

  for (const [failure, label] of [['down', 'the connection drops'], ['busy', 'the server says "later"'], ['login', 'the login is refused']] as const) {
    it(`tries again later when ${label}`, async () => {
      mode = failure;
      await queueWelcome();
      await processEmailQueue();
      let job = await EmailJob.findOne().lean();
      assert.equal(job?.status, 'pending');
      assert.equal(job?.attempts, 1);
      assert.ok(job!.nextAttemptAt > new Date());
      assert.ok(!job?.lastError?.includes('smtp-secret'));

      mode = 'ok';
      await processEmailQueue();
      assert.equal(inbox.length, 0, 'not before its time');
      await dueNow();
      await processEmailQueue();
      job = await EmailJob.findOne().lean();
      assert.equal(job?.status, 'sent');
      assert.equal(inbox.length, 1);
    });
  }

  it('gives up after the last try', async () => {
    mode = 'down';
    await queueWelcome();
    for (let i = 0; i < MAX_EMAIL_ATTEMPTS + 2; i++) {
      await dueNow();
      await processEmailQueue();
    }
    const job = await EmailJob.findOne().lean();
    assert.equal(job?.status, 'failed');
    assert.equal(job?.attempts, MAX_EMAIL_ATTEMPTS);
    assert.equal(job?.sentAt, undefined);
  });

  it('does not repeat an address the server says does not exist', async () => {
    mode = 'reject';
    await queueWelcome();
    await processEmailQueue();
    const job = await EmailJob.findOne().lean();
    assert.equal(job?.status, 'failed');
    assert.equal(job?.attempts, 1);
    assert.ok(!job?.lastError?.includes(EMAIL), 'the address is masked in the error');
  });

  it('picks up an email whose sender crashed, but not one being sent', async () => {
    const job = { to: EMAIL, template: 'welcome', data: { name: 'R' }, status: 'sending', attempts: 1 };
    await EmailJob.create({ ...job, key: 'crashed', lockedUntil: new Date(Date.now() - 1000) });
    await EmailJob.create({ ...job, key: 'busy', lockedUntil: new Date(Date.now() + 60_000) });
    await processEmailQueue();
    assert.equal(inbox.length, 1);
    assert.equal((await EmailJob.findOne({ key: 'busy' }).lean())?.status, 'sending');
  });

  it('waits, without using up tries, while SMTP is not set up', async () => {
    const pass = process.env.EMAIL_PASS;
    delete process.env.EMAIL_PASS;
    try {
      await queueWelcome();
      await processEmailQueue();
      const job = await EmailJob.findOne().lean();
      assert.equal(job?.status, 'pending');
      assert.equal(job?.attempts, 0);
    } finally {
      process.env.EMAIL_PASS = pass;
    }
    await processEmailQueue();
    assert.equal(inbox.length, 1);
  });
});

describe('account emails', () => {
  it('welcomes a new customer once, after the email is verified', async () => {
    const email = 'new@example.com';
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ accountType: 'customer', name: 'Karim Uddin', email, password: PASSWORD, confirmPassword: PASSWORD, phone: '01712345678' });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    await processEmailQueue();
    assert.equal(inbox.length, 1, 'only the code so far');
    const otp = /\b(\d{6})\b/.exec(inbox[0].subject)?.[1];
    assert.equal(await EmailJob.countDocuments(), 0, 'codes are never stored in the queue');

    const body = { email, ticket: res.body.verification.ticket, otp };
    assert.equal((await request(app).post('/api/v1/auth/verify-otp').send(body)).status, 201);
    await request(app).post('/api/v1/auth/verify-otp').send(body);
    await processEmailQueue();
    const welcomes = inbox.filter((m) => /^Welcome/.test(m.subject));
    assert.equal(welcomes.length, 1);
    assert.equal(welcomes[0].to, email);
    assert.match(welcomes[0].body, /Karim/);
  });

  it('warns about a changed password, without the password', async () => {
    const res = await request(app)
      .put('/api/v1/users/change-password')
      .set('Authorization', `Bearer ${customer.token}`)
      .send({ currentPassword: PASSWORD, newPassword: 'BrandNew456', confirmPassword: 'BrandNew456' });
    assert.equal(res.status, 200);
    await processEmailQueue();
    assert.equal(inbox.length, 1);
    assert.match(inbox[0].subject, /password was changed/);
    assert.ok(!inbox[0].body.includes('BrandNew456') && !inbox[0].body.includes(PASSWORD));
  });

  it('tells the old address about an email change, and nobody when only the name changes', async () => {
    const save = (body: object) =>
      request(app).put('/api/v1/users/profile').set('Authorization', `Bearer ${customer.token}`).send(body);
    assert.equal((await save({ name: 'Rahim Khan', email: EMAIL, phone: '01712345678' })).status, 200);
    await processEmailQueue();
    assert.equal(inbox.length, 0);

    assert.equal((await save({ name: 'Rahim Khan', email: 'other@example.com', phone: '01712345678' })).status, 200);
    await processEmailQueue();
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].to, EMAIL);
    assert.match(inbox[0].body, /ot\*\*\*@example\.com/);
    assert.ok(!inbox[0].body.includes('other@example.com'));
  });
});

describe('order emails', () => {
  it('confirms an order with what was saved, escaped', async () => {
    const res = await place();
    assert.equal(res.status, 201);
    assert.equal(res.body.order.pendingEmails, undefined);
    assert.equal(res.body.order.requestId, undefined);
    await settle();
    assert.equal(inbox.length, 1);
    const { to, subject, body } = inbox[0];
    assert.equal(to, EMAIL);
    assert.match(subject, new RegExp(res.body.order.orderNumber));
    for (const part of ['Phone &lt;script&gt;', '৳3,000', 'Cash on delivery', 'House 12, Road 5', `/my-orders/${res.body.order.id}`]) {
      assert.ok(body.includes(part), part);
    }
    assert.ok(!/<td[^>]*>[^<]*<strong[^>]*>Phone <script>/.test(body));
  });

  it('sending the same order again returns it: one order, one stock change, one email', async () => {
    const requestId = crypto.randomUUID();
    const first = await place({ requestId });
    const again = await place({ requestId });
    assert.deepEqual([first.status, again.status], [201, 200]);
    assert.equal(again.body.order.id, first.body.order.id);
    await settle();
    assert.equal(await Order.countDocuments(), 1);
    assert.equal((await Product.findById(productId))?.stock, 8);
    assert.equal(inbox.length, 1);
  });

  it('the same order sent five times at once is still one order', async () => {
    const requestId = crypto.randomUUID();
    const all = await Promise.all(Array.from({ length: 5 }, () => place({ requestId }, 1)));
    assert.equal(new Set(all.map((r) => r.body.order?.id)).size, 1, JSON.stringify(all.map((r) => r.body.message)));
    assert.equal(all.filter((r) => r.status === 201).length, 1);
    await settle();
    assert.equal(await Order.countDocuments(), 1);
    assert.equal((await Product.findById(productId))?.stock, 9);
    assert.equal(inbox.length, 1);
  });

  it('a request id belongs to one customer', async () => {
    const requestId = crypto.randomUUID();
    await place({ requestId });
    const other = await request(app)
      .post('/api/v1/orders')
      .set('Authorization', `Bearer ${admin.token}`)
      .send({ items: [{ productId, quantity: 1 }], addressId: admin.addressId, requestId });
    assert.equal(other.status, 201);
    assert.equal((await place({ requestId: 'short' })).status, 400);
  });

  it('the order goes through while the mail server is down, and the email follows later', async () => {
    mode = 'down';
    assert.equal((await place()).status, 201);
    await settle();
    assert.equal(inbox.length, 0);
    mode = 'ok';
    await dueNow();
    await processEmailQueue();
    assert.equal(inbox.length, 1);
  });

  it('a shipped order is emailed with the tracking details that were entered', async () => {
    const { id } = (await place()).body.order;
    await settle();
    inbox.length = 0;
    const shipment = { courier: ' RedX ', trackingNumber: 'RX-1', trackingUrl: 'https://redx.example/RX-1', estimatedDelivery: '2099-01-31' };
    const res = await setStatus(id, { status: 'shipped', shipment });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body.order.shipment, { ...shipment, courier: 'RedX' });
    await settle();
    assert.equal(inbox.length, 1);
    for (const part of ['RedX', 'RX-1', 'https://redx.example/RX-1', '31 January 2099']) assert.ok(inbox[0].body.includes(part), part);
  });

  it('without tracking details the email does not make any up', async () => {
    const { id } = (await place()).body.order;
    await settle();
    inbox.length = 0;
    assert.equal((await setStatus(id, { status: 'shipped' })).status, 200);
    await settle();
    assert.equal(inbox.length, 1);
    assert.ok(!/Courier|Tracking|Expected by/.test(inbox[0].body));
  });

  it('rejects tracking details that are not valid, and changes nothing', async () => {
    const { id } = (await place()).body.order;
    await settle();
    for (const [field, value] of [['trackingUrl', 'javascript:alert(1)'], ['estimatedDelivery', '2020-01-01'], ['estimatedDelivery', '2099-02-31'], ['courier', 'x'.repeat(61)]]) {
      const res = await setStatus(id, { status: 'shipped', shipment: { [field]: value } });
      assert.equal(res.status, 400);
      assert.ok(res.body.errors[`shipment.${field}`], field);
    }
    await settle();
    assert.equal((await Order.findById(id))?.status, 'placed');
    assert.equal(inbox.length, 1, 'only the confirmation');
  });

  it('delivery sends the status and the payment receipt, once', async () => {
    const { id } = (await place()).body.order;
    await setStatus(id, { status: 'shipped' });
    await settle();
    inbox.length = 0;
    const [a, b] = await Promise.all([setStatus(id, { status: 'delivered' }), setStatus(id, { status: 'delivered' })]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    await settle();
    assert.equal((await setStatus(id, { status: 'delivered' })).status, 409);
    await queueOrderEmails(id);
    await settle();
    assert.deepEqual(inbox.map((m) => m.subject.split(' ')[0]).sort(), ['Payment', 'Your']);
    const receipt = inbox.find((m) => /^Payment/.test(m.subject))!;
    assert.match(receipt.body, /৳3,000/);
    assert.ok(!/Transaction ID/.test(receipt.body), 'cash has no transaction ID');
  });

  it('no payment email before the money is there, and none for a customer’s own request', async () => {
    const forged = await place({ paymentStatus: 'paid', paidAt: new Date() });
    assert.equal(forged.status, 400);
    assert.deepEqual(Object.keys(forged.body.errors), ['paymentStatus', 'paidAt']);
    const { id } = (await place()).body.order;
    assert.equal((await setStatus(id, { status: 'delivered' }, customer.token)).status, 403);
    await setStatus(id, { status: 'shipped' });
    await settle();
    assert.equal(inbox.filter((m) => /^Payment/.test(m.subject)).length, 0);
  });

  it('a cancelled order is emailed once', async () => {
    const { id } = (await place()).body.order;
    await request(app).post(`/api/v1/orders/${id}/cancel`).set('Authorization', `Bearer ${customer.token}`).send({ reason: 'changed_mind' }).expect(200);
    await settle();
    assert.equal(inbox.filter((m) => /Has Been Cancelled/.test(m.subject)).length, 1);
    assert.match(inbox.find((m) => /Has Been Cancelled/.test(m.subject))!.body, /haven’t been charged/);
  });

  it('finds the emails of an order that was saved just before a crash', async () => {
    const { id } = (await place()).body.order;
    await settle();
    await EmailJob.deleteMany({});
    inbox.length = 0;
    await Order.collection.updateOne(
      { _id: new mongoose.Types.ObjectId(id as string) },
      { $set: { pendingEmails: ['placed'], updatedAt: new Date(Date.now() - 5 * 60_000) } },
    );
    await queueMissedOrderEmails();
    await queueMissedOrderEmails();
    await settle();
    assert.equal(inbox.length, 1);
  });
});

describe('templates', () => {
  it('escape what people typed', () => {
    const evil = '<img/src=x onerror=alert(1)>';
    const { html } = renderEmail('welcome', { name: evil, shopName: evil });
    assert.ok(!html.includes('<img/src=x'));
    const alert = renderEmail('securityAlert', { name: evil, event: 'password_changed', at: new Date() });
    assert.ok(!alert.html.includes('<img/src=x'));
  });

  it('have no scripts and always a plain-text version', () => {
    const { html, text } = renderEmail('welcome', { name: 'Rahim' });
    assert.ok(!/<script/i.test(html));
    assert.ok(text.length > 100 && !/<[a-z]/i.test(text));
  });
});

// ---------- The four order emails ----------

const mailAbout = (subject: RegExp) => inbox.find((m) => subject.test(m.subject))!;

describe('order emails: confirmed, shipped, delivered, cancelled', () => {
  it('confirmed (by the seller): the whole order as it was saved, with the address and support', async () => {
    // Sellers confirm their own part: the product becomes a store's.
    const seller = await User.create({
      name: 'Gazi Seller', email: 'gadget@example.com', password: PASSWORD, role: 'seller', isEmailVerified: true,
      seller: { shopName: 'Gadget House', slug: 'gadget-house', status: 'approved', businessType: 'individual', appliedAt: new Date() },
    });
    await Product.collection.updateOne({ _id: new mongoose.Types.ObjectId(productId) }, { $set: { seller: seller._id } });
    const token = (await request(app).post('/api/v1/auth/login').send({ email: 'gadget@example.com', password: PASSWORD })).body.data.accessToken;
    const { id, orderNumber } = (await place()).body.order;
    await settle();
    inbox.length = 0;
    const confirmed = await request(app).patch(`/api/v1/seller/orders/${id}/status`).set('Authorization', `Bearer ${token}`).send({ status: 'confirmed' });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    await settle();
    assert.equal(inbox.length, 1);
    const { to, subject, body } = inbox[0];
    assert.equal(to, EMAIL, 'the customer, from their account');
    assert.equal(subject, `Your Order Has Been Confirmed – Order #${orderNumber}`);
    for (const part of ['Hello Rahim', 'Good news! Your order has been successfully confirmed', 'Order date', 'Gadget House', 'Phone &lt;script&gt;', '৳1,500', 'Subtotal', 'Delivery', '৳3,000', 'Cash on delivery', 'House 12, Road 5', `/my-orders/${id}`, 'support@shopsphere.com.bd']) {
      assert.ok(body.includes(part), part);
    }
    assert.ok(!/Expected by|Tracking/.test(body), 'no delivery date or tracking that nobody entered');
    assert.equal((await EmailJob.findOne({ template: 'packageUpdate' }).lean())?.type, 'order_confirmed');
  });

  it('shipped: the tracking that was entered, and a Track shipment button only with a link', async () => {
    const { id, orderNumber } = (await place()).body.order;
    await setStatus(id, { status: 'shipped', shipment: { courier: 'RedX', trackingNumber: 'RX-9', trackingUrl: 'https://redx.example/RX-9' } });
    await settle();
    const mail = mailAbout(/On Its Way/);
    assert.equal(mail.subject, `Your Order Is On Its Way! – Order #${orderNumber}`);
    for (const part of ['Great news!', 'Use your tracking information below', 'Track shipment', 'href="https://redx.example/RX-9"', 'RX-9']) assert.ok(mail.body.includes(part), part);

    const other = (await place()).body.order;
    await setStatus(other.id, { status: 'shipped', shipment: { courier: 'RedX' } });
    await settle();
    const plain = inbox.filter((m) => /On Its Way/.test(m.subject)).at(-1)!;
    assert.ok(plain.body.includes('RedX'));
    assert.ok(!/Track shipment|tracking information|Tracking number/.test(plain.body));
  });

  it('delivered: a review button only when the products can be reviewed', async () => {
    const { id, orderNumber } = (await place()).body.order;
    await setStatus(id, { status: 'shipped' });
    await setStatus(id, { status: 'delivered' });
    await settle();
    const mail = mailAbout(/Delivered/);
    assert.equal(mail.subject, `Your Order Has Been Delivered – Order #${orderNumber}`);
    assert.match(mail.body, /successfully delivered\. We hope you enjoy your purchase/);
    // ShopSphere's own product: no store review.
    assert.ok(!mail.body.includes('Review your products'));

    assert.equal((await EmailJob.findOne({ template: 'orderStatus' }).lean())?.type, 'order_delivered');
    const base = {
      name: 'Rahim', orderId: id, orderNumber, placedAt: new Date(), items: [{ title: 'Phone', image: '', price: 1500, quantity: 2 }],
      itemsTotal: 3000, shippingFee: 0, total: 3000, paymentMethod: 'cod', at: new Date(), status: 'delivered' as const,
      shippingAddress: { fullName: 'Rahim', phone: '', street: '', city: 'Dhaka', state: '', postalCode: '', country: '' },
    };
    const reviewable = renderEmail('orderStatus', { ...base, paid: true, reviewable: true });
    assert.ok(reviewable.html.includes('Review your products') && reviewable.html.includes(`/my-orders/${id}#items`));
    assert.ok(reviewable.text.includes(`Review your products: https://shop.example.com/my-orders/${id}#items`));
    assert.ok(!renderEmail('orderStatus', { ...base, paid: false, reviewable: true }).html.includes('Review your products'), 'not before it is paid');
  });

  it('cancelled: the details, and never a refund that did not happen', async () => {
    const { id, orderNumber } = (await place()).body.order;
    await request(app).post(`/api/v1/orders/${id}/cancel`).set('Authorization', `Bearer ${customer.token}`).send({ reason: 'changed_mind' }).expect(200);
    await settle();
    const mail = mailAbout(/Cancelled/);
    assert.equal(mail.subject, `Your Order Has Been Cancelled – Order #${orderNumber}`);
    for (const part of ['your order has been cancelled', 'Please review the cancellation details below', 'Cancelled on', 'Changed my mind', 'Cash on delivery', '৳3,000', 'Not needed, nothing was paid']) {
      assert.ok(mail.body.includes(part), part);
    }
    assert.ok(!/Refunded|refund was sent|You’ll get/.test(mail.body));

    const job = await EmailJob.findOne({ template: 'cancellation' }).lean();
    assert.equal(job?.type, 'order_cancelled');
    const paid = { name: 'Rahim', to: 'customer' as const, event: 'cancelled' as const, orderId: id, orderNumber, items: [], reason: 'x', by: '', status: 'Cancelled', orderCancelled: true, at: new Date(), total: 3000, paymentMethod: 'cod' };
    const label = (status: 'pending' | 'processing' | 'refunded' | 'failed') => renderEmail('cancellation', { ...paid, refund: { status, amount: 3000, reference: '' } }).text;
    assert.match(label('pending'), /Refund: Refund pending: ৳3,000/);
    assert.match(label('failed'), /Refund: Refund delayed/);
    assert.ok(!/Refunded/.test(label('pending')));
  });

  it('every one of them has a plain-text version without HTML', async () => {
    const { id } = (await place()).body.order;
    await setStatus(id, { status: 'shipped' });
    await setStatus(id, { status: 'delivered' });
    await settle();
    assert.ok(inbox.length >= 4, 'received, shipped, delivered, payment');
    for (const m of inbox) assert.match(m.raw, /Content-Type: text\/plain/i, m.subject);
  });
});

// ---------- The email log (admins) ----------

const asAdmin = (method: 'get' | 'post', url: string, token = admin.token) => request(app)[method](`/api/v1/admin/email-logs${url}`).set('Authorization', `Bearer ${token}`);

describe('email log', () => {
  it('shows what each email is about and how it went, never its contents', async () => {
    const { id, orderNumber } = (await place()).body.order;
    await settle();
    const res = await asAdmin('get', '').expect(200);
    assert.equal(res.body.total, 1);
    const [log] = res.body.logs;
    assert.deepEqual(
      [log.type, log.status, log.recipient, log.orderId, log.orderNumber, log.attempts, log.maxAttempts, log.canRetry, log.lastError],
      ['order_received', 'sent', EMAIL, id, orderNumber, 1, MAX_EMAIL_ATTEMPTS, false, null],
    );
    assert.equal(log.subject, `We’ve Received Your Order – Order #${orderNumber}`);
    assert.ok(log.sentAt && log.lastAttemptAt);
    assert.equal(log.data, undefined);
    const one = (await asAdmin('get', `/${log.id}`).expect(200)).body.log;
    assert.equal(one.event, `order:${id}:placed`);
    assert.equal(JSON.stringify(one).includes('House 12'), false, 'no address');
    const job = await EmailJob.findById(log.id).lean();
    assert.equal(job?.data, undefined, 'contents removed once sent');
    assert.equal(String(job?.user), String(customer.user._id));
  });

  it('is for admins only', async () => {
    await request(app).get('/api/v1/admin/email-logs').expect(401);
    for (const url of ['', '/statistics', `/${new mongoose.Types.ObjectId()}`]) await asAdmin('get', url, customer.token).expect(403);
    await asAdmin('post', `/${new mongoose.Types.ObjectId()}/retry`, customer.token).expect(403);
    await asAdmin('get', '/not-an-id').expect(404);
    await asAdmin('get', `/${new mongoose.Types.ObjectId()}`).expect(404);
    await asAdmin('post', `/${new mongoose.Types.ObjectId()}/retry`).expect(404);
  });

  it('filters by status and type, and finds an order number or an address', async () => {
    const first = (await place()).body.order;
    await settle();
    mode = 'reject';
    const second = (await place()).body.order;
    await settle();
    await queueWelcome('welcome:x', 'karim@example.com');
    await processEmailQueue();

    const list = async (query: string) => (await asAdmin('get', query).expect(200)).body;
    assert.deepEqual((await list('?status=failed')).logs.map((l: { orderNumber: string }) => l.orderNumber).sort(), [null, second.orderNumber].sort());
    assert.equal((await list('?type=order_received')).total, 2);
    assert.equal((await list('?type=welcome&status=failed')).total, 1);
    assert.deepEqual((await list(`?search=%23${first.orderNumber.toLowerCase()}`)).logs.map((l: { orderId: string }) => l.orderId), [first.id]);
    assert.equal((await list('?search=karim')).total, 1);
    assert.equal((await list('?search=.*')).total, 0, 'the search is text, not a pattern');
    assert.equal((await list('?limit=1&page=2')).logs.length, 1);
    await asAdmin('get', '?status=lost').expect(400);
    await asAdmin('get', '?type=spam').expect(400);
  });

  it('counts them', async () => {
    await place();
    await settle();
    mode = 'reject';
    await place();
    await settle();
    const { stats } = (await asAdmin('get', '/statistics').expect(200)).body;
    assert.deepEqual([stats.total, stats.sent, stats.pending, stats.sending, stats.failed], [2, 1, 0, 0, 1]);
    assert.deepEqual(stats.today, { sent: 1, failed: 1 });
    assert.deepEqual(stats.byType, [{ type: 'order_received', total: 2, sent: 1, failed: 1 }]);
  });

  it('a failed email can be sent again, once, to its own recipient', async () => {
    mode = 'reject';
    await place();
    await settle();
    const [log] = (await asAdmin('get', '?status=failed').expect(200)).body.logs;
    assert.equal(log.canRetry, true);
    assert.ok(!log.lastError.includes(EMAIL), 'the address is masked in the reason');
    assert.ok((await EmailJob.findById(log.id).lean())?.data, 'kept, so it can be sent again');

    mode = 'ok';
    const [a, b] = await Promise.all([asAdmin('post', `/${log.id}/retry`), asAdmin('post', `/${log.id}/retry`)]);
    assert.deepEqual([a.status, b.status].sort(), [200, 409]);
    await settle();
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].to, EMAIL);
    const after = (await asAdmin('get', `/${log.id}`).expect(200)).body.log;
    assert.deepEqual([after.status, after.retries, after.attempts, after.canRetry], ['sent', 1, 1, false]);
    assert.equal((await asAdmin('post', `/${log.id}/retry`).expect(409)).body.message, 'This email was already sent.');
    await settle();
    assert.equal(inbox.length, 1, 'never twice');
  });

  it('a failed email without its contents cannot be sent again', async () => {
    mode = 'reject';
    await place();
    await settle();
    const job = await EmailJob.findOne({ status: 'failed' });
    await EmailJob.updateOne({ _id: job!._id }, { $unset: { data: 1 } });
    const [log] = (await asAdmin('get', '?status=failed').expect(200)).body.logs;
    assert.equal(log.canRetry, false);
    assert.match((await asAdmin('post', `/${job!._id}/retry`).expect(409)).body.message, /can’t be sent again/);
  });
});

// ---------- The separate worker ----------

describe('email worker', () => {
  it('with EMAIL_WORKER=separate the API only queues, and the worker sends', async () => {
    process.env.EMAIL_WORKER = 'separate';
    try {
      const res = await place();
      assert.equal(res.status, 201, 'the order does not wait for the mail server');
      for (let i = 0; i < 200 && !(await EmailJob.exists({})); i++) await new Promise((r) => setTimeout(r, 10));
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(inbox.length, 0);
      assert.equal((await EmailJob.findOne().lean())?.status, 'pending');

      const stop = startEmailWorker(undefined, { everyMs: 50 });
      for (let i = 0; i < 200 && !inbox.length; i++) await new Promise((r) => setTimeout(r, 10));
      await stop();
      assert.equal(inbox.length, 1);
      assert.equal((await EmailJob.findOne().lean())?.status, 'sent');
    } finally {
      delete process.env.EMAIL_WORKER;
    }
  });

  it('stopping waits for the email being sent, and leaves the rest queued', async () => {
    process.env.EMAIL_WORKER = 'separate';
    try {
      await queueWelcome('welcome:a');
      const stop = startEmailWorker(undefined, { everyMs: 10_000 });
      for (let i = 0; i < 200 && !inbox.length; i++) await new Promise((r) => setTimeout(r, 10));
      await stop();
      assert.equal(inbox.length, 1);
      assert.ok(!(await EmailJob.exists({ status: 'sending' })), 'nothing left half sent');
      await queueWelcome('welcome:b');
      await new Promise((r) => setTimeout(r, 50));
      assert.equal(await EmailJob.countDocuments({ status: 'pending' }), 1, 'a stopped worker sends nothing more');
    } finally {
      delete process.env.EMAIL_WORKER;
    }
  });
});
