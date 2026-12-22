// Welcome coupon tests: handing out, the welcome email, checking, redeeming, restoring, admin.
//
//   npm test
//
// In-memory MongoDB and a stub mailer (emails are recorded, not sent).

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
for (const name of ['LOGIN_RATE_LIMIT', 'REGISTER_RATE_LIMIT', 'OTP_VERIFY_RATE_LIMIT', 'COUPON_CHECK_RATE_LIMIT']) {
  process.env[name] = '100000';
}
for (const name of ['CLIENT_URL', 'JWT_SECRET']) delete process.env[name];

interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}
const outbox: Mail[] = [];
let mailFails = false;
mock.module(new URL('../src/config/mailer.ts', import.meta.url).href, {
  namedExports: {
    sendMail: async (mail: Mail) => {
      if (mailFails && /^Welcome/.test(mail.subject)) throw new Error('SMTP down');
      outbox.push(mail);
    },
    isMailConfigured: () => true,
    verifyMailer: async () => true,
  },
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Order } = await import('../src/models/Order.ts');
const { default: Product } = await import('../src/models/Product.js');
const { default: Coupon } = await import('../src/models/Coupon.ts');
const { default: CouponSettings } = await import('../src/models/CouponSettings.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { processEmailQueue } = await import('../src/services/emailService.ts');
const { issueWelcomeCoupon } = await import('../src/services/coupons.ts');
const { resumeWelcomes } = await import('../src/services/welcome.ts');

// ---------- Helpers ----------

const PASSWORD = 'Secret123';
const ADDRESS = { fullName: 'Rahim Ahmed', phone: '+8801712345678', street: 'House 12, Road 5', city: 'Dhaka', state: 'Dhaka', postalCode: '1212', country: 'Bangladesh', isDefault: true };

interface Session {
  id: string;
  token: string;
  addressId: string;
}
const signIn = async (email: string, role = 'customer'): Promise<Session> => {
  const user = await User.create({ name: 'Rahim Ahmed', email, password: PASSWORD, role, isEmailVerified: true, addresses: [ADDRESS] });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { id: user.id, token: res.body.data.accessToken, addressId: String((user.addresses as unknown as { _id: unknown }[])[0]._id) };
};
const call = (method: 'get' | 'post' | 'put' | 'patch', path: string, who?: Session) => {
  const r = request(app)[method](path);
  return who ? r.set('Authorization', `Bearer ${who.token}`) : r;
};

let customer: Session;
let other: Session;
let admin: Session;
let productId: string; // ৳600, 100 in stock

const giveCoupon = async (who = customer) => (await issueWelcomeCoupon(who.id))!;
const validate = (code: unknown, quantity = 2, who = customer) =>
  call('post', '/api/v1/coupons/validate', who).send({ code, items: [{ productId, quantity }] });
const place = (extra: Record<string, unknown> = {}, quantity = 2, who = customer) =>
  call('post', '/api/v1/orders', who).send({ items: [{ productId, quantity }], addressId: who.addressId, paymentMethod: 'cod', ...extra });
const setStatus = (id: string, status: string) => call('patch', `/api/v1/orders/${id}/status`, admin).send({ status });
const cancel = (id: string) => call('post', `/api/v1/orders/${id}/cancel`, customer).send({ reason: 'changed_mind' });
const mine = async (who = customer) => (await call('get', '/api/v1/coupons/my-coupons', who)).body.coupons;
const stock = async () => (await Product.findById(productId))!.stock;

const startSignUp = async (email: string, extra: Record<string, unknown> = {}) => {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ accountType: 'customer', name: 'Karim Uddin', email, password: PASSWORD, confirmPassword: PASSWORD, phone: '01712345678', ...extra });
  assert.equal(res.status, 202, JSON.stringify(res.body));
  return { email, ticket: res.body.verification.ticket, otp: /\b(\d{6})\b/.exec(outbox.at(-1)!.subject)![1] };
};
const verify = (body: object) => request(app).post('/api/v1/auth/verify-otp').send(body);
const welcomes = () => outbox.filter((m) => /^Welcome/.test(m.subject));

let mongod: MongoMemoryServer;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([User, Order, Product, Coupon, EmailJob].map((m) => (m as mongoose.Model<unknown>).init()));
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  // Order emails of the previous test are queued in the background.
  for (let i = 0; i < 100 && (await Order.exists({ 'pendingEmails.0': { $exists: true } })); i++) await new Promise((r) => setTimeout(r, 10));
  await processEmailQueue();
  await Promise.all([User, Order, Product, Coupon, CouponSettings, EmailJob].map((m) => (m as mongoose.Model<unknown>).deleteMany({})));
  outbox.length = 0;
  mailFails = false;
  customer = await signIn('a@example.com');
  other = await signIn('b@example.com');
  admin = await signIn('admin@example.com', 'admin');
  const { insertedId } = await Product.collection.insertOne({ title: 'Phone', brand: 'Acme', image: '', price: 600, stock: 100, sold: 0 });
  productId = String(insertedId);
});

// ---------- Tests ----------

describe('new members', () => {
  it('get one coupon with the default rules, and one email with it', async () => {
    const signUp = await startSignUp('new@example.com');
    assert.equal(await Coupon.countDocuments(), 0, 'nothing before the email is verified');
    const res = await verify(signUp);
    assert.equal(res.status, 201);
    const { welcomeCoupon } = res.body.data;
    assert.match(welcomeCoupon.code, /^WELCOME-[2-9A-HJKMNP-Z]{8}$/);
    assert.equal(welcomeCoupon.state, 'active');

    const saved = await Coupon.findOne().lean();
    assert.deepEqual(
      [saved!.type, saved!.value, saved!.maxDiscount, saved!.minPurchase, saved!.usageLimit, saved!.usedCount, saved!.category],
      ['percentage', 10, 500, 1000, 1, 0, 'welcome'],
    );
    const days = (saved!.expiresAt.getTime() - Date.now()) / 86_400_000;
    assert.ok(days >= 30 && days < 31, String(days));

    await processEmailQueue();
    assert.equal(welcomes().length, 1);
    const mail = welcomes()[0];
    assert.equal(mail.to, 'new@example.com');
    assert.equal(mail.subject, 'Welcome to ShopSphere! Enjoy Your Exclusive 10% Discount');
    for (const part of ['Karim', welcomeCoupon.code, '10% OFF', '৳500', '৳1,000', 'Valid until', 'Shop Now']) {
      assert.ok(mail.html.includes(part), part);
    }
    assert.ok(mail.text.includes(welcomeCoupon.code));
    assert.ok(!mail.html.includes(String(saved!._id)) && !mail.html.includes(String(saved!.user)), 'no database ids');
    assert.equal(await User.countDocuments({ welcomePending: true }), 0);
  });

  it('repeating the sign-up requests gives no second coupon or email', async () => {
    const signUp = await startSignUp('new@example.com');
    const results = await Promise.all([verify(signUp), verify(signUp), verify(signUp)]);
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    const user = await User.findOne({ email: 'new@example.com' });
    const again = await Promise.all(Array.from({ length: 6 }, () => issueWelcomeCoupon(user!.id)));
    assert.equal(new Set(again.map((c) => c!.code)).size, 1);
    await processEmailQueue();
    assert.equal(await Coupon.countDocuments(), 1);
    assert.equal(welcomes().length, 1);
  });

  it('every member gets a different code', async () => {
    const ids = Array.from({ length: 100 }, () => new mongoose.Types.ObjectId());
    const codes = await Promise.all(ids.map(async (id) => (await issueWelcomeCoupon(id))!.code));
    assert.equal(new Set(codes).size, 100);
  });

  it('keep their coupon when the email can’t be sent; the email follows later', async () => {
    mailFails = true;
    const signUp = await startSignUp('new@example.com');
    assert.equal((await verify(signUp)).status, 201);
    await processEmailQueue();
    assert.equal(welcomes().length, 0);
    assert.equal(await Coupon.countDocuments(), 1);
    mailFails = false;
    await EmailJob.updateMany({}, { nextAttemptAt: new Date(0) });
    await processEmailQueue();
    assert.equal(welcomes().length, 1);
  });

  it('whose welcome was interrupted by a crash get it later, once', async () => {
    await User.collection.updateOne(
      { email: 'a@example.com' },
      { $set: { welcomePending: true, createdAt: new Date(Date.now() - 5 * 60_000) } },
    );
    await resumeWelcomes();
    await resumeWelcomes();
    await processEmailQueue();
    assert.equal((await mine()).length, 1);
    assert.equal(welcomes().length, 1);
    assert.equal((await mine(other)).length, 0, 'older accounts get nothing');
  });

  it('get a plain welcome email while coupons are switched off', async () => {
    const settings = { enabled: false, discountPercent: 10, maxDiscount: 500, minPurchase: 1000, validityDays: 30 };
    assert.equal((await call('put', '/api/v1/admin/coupons/settings', admin).send(settings)).status, 200);
    const res = await verify(await startSignUp('new@example.com'));
    assert.equal(res.body.data.welcomeCoupon, null);
    await processEmailQueue();
    assert.equal(await Coupon.countDocuments(), 0);
    assert.equal(welcomes()[0].subject, 'Welcome to ShopSphere – Happy Shopping!');
    assert.equal((await request(app).get('/api/v1/coupons/welcome-offer')).body.offer, null);
  });
});

describe('my coupons', () => {
  it('shows only my own, and needs a sign-in', async () => {
    const coupon = await giveCoupon();
    const [shown] = await mine();
    assert.equal(shown.code, coupon.code);
    assert.equal(shown.user, undefined);
    assert.deepEqual(await mine(other), []);
    assert.equal((await call('get', `/api/v1/coupons/${shown.id}`, customer)).status, 200);
    assert.equal((await call('get', `/api/v1/coupons/${shown.id}`, other)).status, 404);
    assert.equal((await call('get', '/api/v1/coupons/not-an-id', customer)).status, 404);
    for (const path of ['/api/v1/coupons/my-coupons', `/api/v1/coupons/${shown.id}`]) assert.equal((await call('get', path)).status, 401);
    assert.equal((await call('post', '/api/v1/coupons/validate').send({ code: coupon.code })).status, 401);
  });
});

describe('checking a coupon', () => {
  it('works out the discount from the database prices and does not use it up', async () => {
    const { code } = await giveCoupon();
    const res = await validate(` ${code.toLowerCase()} `);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const { itemsTotal, discount, shippingFee, total } = res.body;
    assert.deepEqual([itemsTotal, discount, shippingFee, total], [1200, 120, 0, 1080]);
    assert.equal((await mine())[0].state, 'active');
  });

  it('never takes off more than the maximum', async () => {
    const { code } = await giveCoupon();
    assert.equal((await validate(code, 10)).body.discount, 500); // 10% of 6,000 is 600
  });

  it('says why a coupon can’t be used', async () => {
    const { code, _id } = await giveCoupon();
    const refused = async (res: request.Response, status: number, message: string) => {
      assert.equal(res.status, status);
      assert.equal(res.body.message, message);
    };
    await refused(await validate('WELCOME-NOPE2345'), 404, 'Invalid coupon code.');
    await refused(await validate({ $ne: null }), 404, 'Invalid coupon code.');
    await refused(await validate(code, 2, other), 403, 'This coupon is not assigned to your account.');
    await refused(await validate(code, 1), 409, 'Minimum purchase amount of ৳1,000 is required.');
    await Coupon.updateOne({ _id }, { status: 'disabled' });
    await refused(await validate(code), 409, 'This coupon is not active.');
    await Coupon.updateOne({ _id }, { status: 'active', expiresAt: new Date(Date.now() - 1000) });
    await refused(await validate(code), 409, 'This coupon has expired.');
    assert.equal((await mine())[0].state, 'expired');
    await Coupon.updateOne({ _id }, { usedCount: 1 });
    await refused(await validate(code), 409, 'You have already used this coupon.');
  });
});

describe('ordering with a coupon', () => {
  it('takes off the server’s discount, never one from the browser, and marks the coupon used', async () => {
    const { code } = await giveCoupon();
    const forged = await place({ couponCode: code, discount: 9999, total: 1 });
    assert.equal(forged.status, 400);
    assert.deepEqual(Object.keys(forged.body.errors), ['discount', 'total']);
    const res = await place({ couponCode: code });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    const { order } = res.body;
    assert.deepEqual([order.itemsTotal, order.discount, order.shippingFee, order.total, order.couponCode], [1200, 120, 0, 1080, code]);

    const saved = await Coupon.findOne({ code }).lean();
    assert.equal(saved!.usedCount, 1);
    assert.equal(String(saved!.redeemedOrder), order.id);
    assert.equal(String(saved!.user), customer.id);
    assert.equal(saved!.redeemedDiscount, 120);
    assert.ok(saved!.redeemedAt);

    const again = await place({ couponCode: code });
    assert.equal(again.status, 409);
    assert.equal(again.body.code, 'COUPON_USED');
    assert.equal(await stock(), 98, 'the refused order took nothing out of stock');
  });

  it('shows the discount in the confirmation email', async () => {
    const { code } = await giveCoupon();
    await place({ couponCode: code });
    for (let i = 0; i < 100 && !(await EmailJob.exists({ template: 'orderConfirmation' })); i++) await new Promise((r) => setTimeout(r, 10));
    await processEmailQueue();
    const mail = outbox.find((m) => /^We’ve Received Your Order/.test(m.subject))!;
    assert.ok(mail.text.includes(`Discount (${code}): -৳120`));
    assert.ok(mail.text.includes('Total: ৳1,080'));
  });

  it('five orders at the same moment: only one gets the coupon', async () => {
    const { code } = await giveCoupon();
    const results = await Promise.all(Array.from({ length: 5 }, () => place({ couponCode: code })));
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409, 409, 409]);
    assert.equal(await Order.countDocuments(), 1);
    assert.equal(await stock(), 98);
    assert.equal((await Coupon.findOne({ code }))!.usedCount, 1);
  });

  it('the same order sent again, or twice at once, returns the first one', async () => {
    const { code } = await giveCoupon();
    const requestId = crypto.randomUUID();
    const results = await Promise.all([1, 2, 3].map(() => place({ couponCode: code, requestId })));
    const later = await place({ couponCode: code, requestId });
    assert.deepEqual([...results, later].map((r) => r.status).sort(), [200, 200, 200, 201]);
    assert.equal(new Set([...results, later].map((r) => r.body.order.id)).size, 1);
    assert.equal(await stock(), 98);
  });

  it('refuses someone else’s coupon and a too small order', async () => {
    const { code } = await giveCoupon();
    assert.equal((await place({ couponCode: code }, 2, other)).status, 403);
    assert.equal((await place({ couponCode: code }, 1)).body.code, 'COUPON_MIN_PURCHASE');
    assert.equal((await place({ couponCode: '<script>' })).status, 400);
    assert.equal(await stock(), 100);
    assert.equal(await Order.countDocuments(), 0);
    assert.equal((await mine())[0].state, 'active');
  });

  it('an order that can’t be saved gives the coupon and the stock back', async () => {
    const { code } = await giveCoupon();
    const create = mock.method(Order, 'create', async () => {
      throw new Error('database is down');
    });
    try {
      assert.equal((await place({ couponCode: code })).status, 500);
    } finally {
      create.mock.restore();
    }
    assert.equal((await mine())[0].state, 'active');
    assert.equal(await stock(), 100);
  });

  it('cancelling gives the coupon back once; delivery doesn’t', async () => {
    const { code } = await giveCoupon();
    const first = (await place({ couponCode: code })).body.order;
    assert.equal((await cancel(first.id)).status, 200);
    let [coupon] = await mine();
    assert.equal(coupon.state, 'active');
    assert.equal(coupon.redeemedOrderId, null);

    const second = (await place({ couponCode: code })).body.order;
    assert.equal((await cancel(first.id)).status, 409);
    await setStatus(second.id, 'shipped');
    await setStatus(second.id, 'delivered');
    [coupon] = await mine();
    assert.equal(coupon.state, 'used');
    assert.equal(coupon.redeemedOrderId, second.id);
  });

  it('a coupon left used by a crash is freed again', async () => {
    const { _id } = await giveCoupon();
    const used = { usedCount: 1, redeemedOrder: new mongoose.Types.ObjectId() };
    await Coupon.updateOne({ _id }, { ...used, redeemedAt: new Date() });
    assert.equal((await mine())[0].state, 'used', 'the order may still be on its way');
    await Coupon.updateOne({ _id }, { ...used, redeemedAt: new Date(Date.now() - 10 * 60_000) });
    assert.equal((await mine())[0].state, 'active');
  });

  it('orders without a coupon stay as they were', async () => {
    const { order } = (await place({}, 1)).body;
    assert.deepEqual([order.itemsTotal, order.discount, order.shippingFee, order.total, order.couponCode], [600, 0, 60, 660, undefined]);
  });
});

describe('admin', () => {
  const rules = { enabled: true, discountPercent: 20, maxDiscount: 300, minPurchase: 0, validityDays: 7 };

  it('is closed to everyone else', async () => {
    for (const path of ['/api/v1/admin/coupons', '/api/v1/admin/coupons/settings']) {
      assert.equal((await call('get', path)).status, 401);
      assert.equal((await call('get', path, customer)).status, 403);
    }
    assert.equal((await call('put', '/api/v1/admin/coupons/settings', customer).send(rules)).status, 403);
    assert.equal(await CouponSettings.countDocuments(), 0);
  });

  it('new rules apply to new coupons only', async () => {
    const old = await giveCoupon();
    const res = await call('put', '/api/v1/admin/coupons/settings', admin).send(rules);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.settings, rules);
    const fresh = await giveCoupon(other);
    assert.deepEqual([fresh.value, fresh.maxDiscount, fresh.minPurchase], [20, 300, 0]);
    assert.equal((await Coupon.findById(old._id))!.value, 10);
    assert.equal((await validate(fresh.code, 1, other)).body.discount, 120);
    const { enabled, ...offer } = rules;
    assert.ok(enabled);
    assert.deepEqual((await request(app).get('/api/v1/coupons/welcome-offer')).body.offer, offer);
  });

  it('rejects rules that make no sense', async () => {
    for (const bad of [{ discountPercent: 0 }, { discountPercent: 100 }, { discountPercent: 10.5 }, { maxDiscount: -1 }, { minPurchase: '1000' }, { validityDays: 0 }, { enabled: 'yes' }]) {
      const res = await call('put', '/api/v1/admin/coupons/settings', admin).send({ ...rules, ...bad });
      assert.equal(res.status, 400);
      assert.deepEqual(Object.keys(res.body.errors), Object.keys(bad));
    }
  });

  it('lists and searches coupons, with the customer and the order', async () => {
    const a = await giveCoupon();
    const b = await giveCoupon(other);
    const { order } = (await place({ couponCode: a.code })).body;
    const list = async (query = '') => (await call('get', `/api/v1/admin/coupons?${query}`, admin)).body;

    const all = await list();
    assert.deepEqual(all.counts, { all: 2, active: 1, used: 1, expired: 0 });
    const row = all.coupons.find((c: { code: string }) => c.code === a.code);
    assert.equal(row.customer.email, 'a@example.com');
    assert.equal(row.order.orderNumber, order.orderNumber);
    assert.equal(row.redeemedDiscount, 120);

    const codes = async (query: string) => (await list(query)).coupons.map((c: { code: string }) => c.code);
    assert.deepEqual(await codes('status=used'), [a.code]);
    assert.deepEqual(await codes('status=active'), [b.code]);
    assert.deepEqual(await codes(`search=${b.code.toLowerCase()}`), [b.code]);
    assert.deepEqual(await codes('search=a@example'), [a.code]);
    assert.deepEqual(await codes(`search=${other.id}`), [b.code]);
    assert.deepEqual(await codes('search=.*'), []);
    assert.equal((await call('get', '/api/v1/admin/coupons?status=nope', admin)).status, 400);
  });
});
