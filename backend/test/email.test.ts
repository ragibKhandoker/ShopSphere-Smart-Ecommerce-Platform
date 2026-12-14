// Email tests: the queue (delivery, retries, duplicates), and the welcome, order, payment and
// security emails that the API sends through it.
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
const { MAX_EMAIL_ATTEMPTS, processEmailQueue, queueEmail } = await import('../src/services/emailService.ts');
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
  const res = await request(app).post('/api/auth/login').send({ email, password: PASSWORD });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { user, token: res.body.data.accessToken as string, addressId: String((user.addresses as unknown as { _id: unknown }[])[0]._id) };
};
type Session = Awaited<ReturnType<typeof signIn>>;

let customer: Session;
let admin: Session;
let productId: string;

const place = (extra: Record<string, unknown> = {}, quantity = 2) =>
  request(app)
    .post('/api/orders')
    .set('Authorization', `Bearer ${customer.token}`)
    .send({ items: [{ productId, quantity }], addressId: customer.addressId, paymentMethod: 'cod', ...extra });
const setStatus = (id: string, body: Record<string, unknown>, token = admin.token) =>
  request(app).patch(`/api/orders/${id}/status`).set('Authorization', `Bearer ${token}`).send(body);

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
      .post('/api/auth/register')
      .send({ accountType: 'customer', name: 'Karim Uddin', email, password: PASSWORD, confirmPassword: PASSWORD, phone: '01712345678' });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    await processEmailQueue();
    assert.equal(inbox.length, 1, 'only the code so far');
    const otp = /\b(\d{6})\b/.exec(inbox[0].subject)?.[1];
    assert.equal(await EmailJob.countDocuments(), 0, 'codes are never stored in the queue');

    const body = { email, ticket: res.body.verification.ticket, otp };
    assert.equal((await request(app).post('/api/auth/verify-otp').send(body)).status, 201);
    await request(app).post('/api/auth/verify-otp').send(body);
    await processEmailQueue();
    const welcomes = inbox.filter((m) => /^Welcome/.test(m.subject));
    assert.equal(welcomes.length, 1);
    assert.equal(welcomes[0].to, email);
    assert.match(welcomes[0].body, /Karim/);
  });

  it('warns about a changed password, without the password', async () => {
    const res = await request(app)
      .put('/api/users/change-password')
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
      request(app).put('/api/users/profile').set('Authorization', `Bearer ${customer.token}`).send(body);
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
      .post('/api/orders')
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
    assert.deepEqual(inbox.map((m) => m.subject.split(' ')[0]).sort(), ['Order', 'Payment']);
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
    await request(app).post(`/api/orders/${id}/cancel`).set('Authorization', `Bearer ${customer.token}`).send({ reason: 'changed_mind' }).expect(200);
    await settle();
    assert.equal(inbox.filter((m) => /was cancelled/.test(m.subject)).length, 1);
    assert.match(inbox.find((m) => /was cancelled/.test(m.subject))!.body, /haven’t been charged/);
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
