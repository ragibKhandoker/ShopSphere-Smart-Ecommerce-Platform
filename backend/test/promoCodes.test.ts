// Promo codes and the note to the seller: every rule of a code, its limits when many order at once, what it takes
// off which products, cancelling, the admin pages, and who can read a note (docs/COUPONS.md, docs/SELLER_ORDERS.md).
//
//   npm test
//
// In-memory MongoDB, everything twice: as a replica set like Atlas, where using a code and saving the order is one
// transaction, and as a single server without transactions.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import type { CouponQuote, Order as OrderJson, PromoCode, SavePromoCodeRequest, SellerOrderDetails, SellerOrderNote } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { MongoMemoryReplSet, MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: '100000',
  COUPON_CHECK_RATE_LIMIT: '100000',
  ORDER_PLACE_RATE_LIMIT: '100000',
  ORDER_CANCEL_RATE_LIMIT: '100000',
});
for (const name of ['EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'CLIENT_URL', 'JWT_SECRET']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: Category } = await import('../src/models/Category.js');
const { default: Coupon } = await import('../src/models/Coupon.ts');
const { default: CouponUsage } = await import('../src/models/CouponUsage.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { default: Order } = await import('../src/models/Order.ts');
const { default: Product } = await import('../src/models/Product.js');
const { default: User } = await import('../src/models/User.js');
const { issueWelcomeCoupon } = await import('../src/services/coupons.ts');
const { renderEmail } = await import('../src/views/emails/index.ts');

const CUSTOMERS = ['rahim', 'karim', 'c1', 'c2', 'c3', 'c4'] as const;
type Who = (typeof CUSTOMERS)[number] | 'gadget' | 'books' | 'admin';
type Name = 'phone' | 'case' | 'novel' | 'mug';
const ids = {} as Record<Who, string>;
const tokens = {} as Record<Who, string>;
const addresses = {} as Record<Who, string>;
const products = {} as Record<Name, string>;
const categories = {} as Record<'electronics' | 'phones' | 'books', string>;
const STOCK = 100;

const setUp = async () => {
  await Promise.all([User, Order, Product, EmailJob, Coupon, CouponUsage, Category].map((m) => (m as typeof Order).init()));
  for (const who of [...CUSTOMERS, 'gadget', 'books', 'admin'] as Who[]) {
    const shop = who === 'gadget' ? 'Gadget House' : who === 'books' ? 'Book Corner' : '';
    const email = `${who}@example.com`;
    const user = await User.create({
      name: `${who} Ahmed`,
      email,
      password: 'Secret123',
      role: shop ? 'seller' : who === 'admin' ? 'admin' : 'customer',
      isEmailVerified: true,
      addresses: [{ fullName: 'Rahim Ahmed', phone: '+8801712345678', street: 'House 12, Road 5', city: 'Dhaka', state: 'Dhaka', postalCode: '1212', country: 'Bangladesh', isDefault: true }],
      ...(shop && { seller: { shopName: shop, slug: shop.toLowerCase().replace(' ', '-'), status: 'approved', businessType: 'individual', appliedAt: new Date() } }),
    });
    ids[who] = String(user._id);
    addresses[who] = String((user.addresses as unknown as { _id: unknown }[])[0]._id);
    tokens[who] = (await request(app).post('/api/v1/auth/login').send({ email, password: 'Secret123' })).body.data.accessToken;
  }
};

/** Phone ৳5,000 and case ৳400 (phones, in electronics; gadget), novel ৳500 (books; books), mug ৳200 (no seller). */
const freshShop = async () => {
  for (let i = 0; i < 300 && (await Order.exists({ 'pendingEmails.0': { $exists: true } })); i++) await new Promise((r) => setTimeout(r, 10));
  await Promise.all([Order, Product, EmailJob, Coupon, CouponUsage, Category].map((m) => (m as typeof Order).deleteMany({})));
  const category = async (name: keyof typeof categories, parentId: string | null = null) => {
    categories[name] = String((await Category.create({ name, slug: name, parentId }))._id);
  };
  await category('electronics');
  await category('phones', categories.electronics);
  await category('books');
  const make = async (name: Name, slug: string, price: number, seller?: Who) => {
    const p = await Product.create({ title: name, brand: 'Generic', category: slug, price, stock: STOCK, image: 'https://example.com/p.jpg', ...(seller && { seller: ids[seller] }) });
    products[name] = String(p._id);
  };
  await make('phone', 'phones', 5000, 'gadget');
  await make('case', 'phones', 400, 'gadget');
  await make('novel', 'books', 500, 'books');
  await make('mug', 'books', 200);
};

// ---------- Calls ----------

const call = (method: 'get' | 'post' | 'patch' | 'put' | 'delete', url: string, who?: Who, body?: object) => {
  const req = request(app)[method](`/api/v1${url}`);
  if (who) req.set('Authorization', `Bearer ${tokens[who]}`);
  return body ? req.send(body) : req;
};
const ok = async (...args: Parameters<typeof call>) => {
  const res = await call(...args);
  assert.ok(res.status < 300, `${args[0]} ${args[1]}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};

const FORM: SavePromoCodeRequest = {
  code: 'SAVE20',
  description: '',
  type: 'percentage',
  value: 20,
  maxDiscount: null,
  minPurchase: 0,
  usageLimit: null,
  perCustomerLimit: 1,
  newCustomersOnly: false,
  startDate: null,
  endDate: null,
  enabled: true,
  categories: [],
  products: [],
  sellers: [],
};
const makeCode = async (extra: Partial<SavePromoCodeRequest> = {}): Promise<PromoCode> => (await ok('post', '/admin/promo-codes', 'admin', { ...FORM, ...extra })).promoCode;

type Cart = Partial<Record<Name, number>>;
const lines = (cart: Cart) => Object.entries(cart).map(([name, quantity]) => ({ productId: products[name as Name], quantity }));
const check = (cart: Cart, code = 'SAVE20', who: Who = 'rahim') => call('post', '/coupons/validate', who, { code, items: lines(cart) });
const quote = async (cart: Cart, code?: string, who?: Who): Promise<CouponQuote> => {
  const res = await check(cart, code, who);
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body;
};
const tryOrder = (cart: Cart, extra: object = {}, who: Who = 'rahim') =>
  call('post', '/orders', who, { items: lines(cart), addressId: addresses[who], paymentMethod: 'cod', ...extra });
const order = async (cart: Cart, extra?: object, who?: Who): Promise<OrderJson> => {
  const res = await tryOrder(cart, extra, who);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.order;
};
const withCode = { couponCode: 'SAVE20' };
const refusal = (res: { status: number; body: { code: string; message: string } }) => [res.status, res.body.code, res.body.message];
const cancel = (id: string, cart?: Cart, who: Who = 'rahim') => ok('post', `/orders/${id}/cancel`, who, { reason: 'changed_mind', ...(cart && { items: lines(cart) }) });
const used = async () => [(await Coupon.findOne({ category: 'promo' }))!.usedCount, await CouponUsage.countDocuments()];
const stockOf = async (name: Name) => (await Product.findById(products[name]))!.stock;
/** A day in Bangladesh, `days` from now. */
const dayFromNow = (days: number) => new Date(Date.now() + days * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });

// ---------- Tests ----------

const suite = (transactions: boolean) => {
  let mongod: MongoMemoryReplSet | MongoMemoryServer;
  before(async () => {
    mongod = transactions ? await MongoMemoryReplSet.create({ replSet: { count: 1 } }) : await MongoMemoryServer.create();
    await mongoose.connect(mongod.getUri());
    await setUp();
  });
  after(async () => {
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    await mongod.stop();
  });
  beforeEach(freshShop);

  describe('what a code takes off', () => {
    it('a percentage, typed in any case and with spaces, up to its maximum', async () => {
      await makeCode({ maxDiscount: 800 });
      const q = await quote({ phone: 1 }, ' save 20 ');
      assert.deepEqual([q.coupon.code, q.itemsTotal, q.discount, q.shippingFee, q.total], ['SAVE20', 5000, 800, 0, 4200]);
      assert.equal(q.coupon.description, '20% off, up to ৳800.');
      assert.equal((await quote({ case: 1, mug: 2 })).discount, 160);
    });

    it('an amount, never more than the products cost', async () => {
      await makeCode({ type: 'fixed', value: 500 });
      assert.equal((await quote({ phone: 1 })).total, 4500);
      const q = await quote({ case: 1 });
      assert.deepEqual([q.discount, q.shippingFee, q.total], [400, 60, 60]);
    });

    it('the delivery fee, also in the order; refused when delivery is free anyway', async () => {
      await makeCode({ type: 'free_shipping', value: 0 });
      const q = await quote({ case: 1 });
      assert.deepEqual([q.discount, q.shippingFee, q.shippingDiscount, q.total], [0, 0, 60, 400]);
      const o = await order({ case: 1 }, { ...withCode, expectedTotal: 400 });
      assert.deepEqual([o.discount, o.shippingFee, o.shippingDiscount, o.total], [0, 0, 60, 400]);
      assert.equal((await CouponUsage.findOne())!.discount, 60);
      assert.deepEqual(refusal(await check({ phone: 1 }, 'SAVE20', 'karim')).slice(0, 2), [409, 'COUPON_NOT_APPLICABLE']);
    });

    it('only products of a category, with those below it, or chosen ones', async () => {
      await makeCode({ categories: [categories.electronics], products: [products.mug] });
      assert.equal((await quote({ phone: 1, novel: 1, mug: 1 })).discount, 1040);
      assert.deepEqual(refusal(await check({ novel: 2 })), [409, 'COUPON_NOT_APPLICABLE', 'This coupon isn’t valid for the products in your cart.']);
    });

    it('only products of chosen shops, together with chosen products', async () => {
      await makeCode({ sellers: [ids.books] });
      const q = await quote({ phone: 1, novel: 2, mug: 1 });
      assert.deepEqual([q.discount, q.coupon.description], [200, '20% off selected products.']);
      for (const cart of [{ phone: 1 }, { mug: 1 }]) assert.deepEqual(refusal(await check(cart)).slice(0, 2), [409, 'COUPON_NOT_APPLICABLE']);
      const o = await order({ phone: 1, novel: 2, mug: 1 }, { ...withCode, expectedTotal: q.total });
      assert.deepEqual([o.discount, o.total, o.coupon!.eligibleSubtotal], [200, 6000, 1000]);
      // The phone was sold at full price, the novels with 20% off.
      assert.equal((await cancel(o.id, { novel: 1 })).order.total, 5600);

      await makeCode({ code: 'BOTH', sellers: [ids.books], products: [products.mug, products.novel] });
      assert.equal((await quote({ phone: 1, novel: 1, mug: 1 }, 'BOTH')).discount, 140, 'the novel counts once');
      await makeCode({ code: 'FIXED', type: 'fixed', value: 900, sellers: [ids.books] });
      assert.equal((await quote({ phone: 1, novel: 1 }, 'FIXED')).discount, 500, 'never more than the shop’s products cost');
    });

    it('is the same in the order as at checkout, and nothing from the browser counts', async () => {
      await makeCode({ maxDiscount: 800 });
      const cart = { phone: 1, novel: 1 };
      const q = await quote(cart);
      const forged = await tryOrder(cart, { ...withCode, discount: 5000, total: 1, shippingDiscount: 60 });
      assert.deepEqual([forged.status, Object.keys(forged.body.errors).sort()], [400, ['discount', 'shippingDiscount', 'total']]);
      const o = await order(cart, { ...withCode, expectedTotal: q.total });
      assert.deepEqual([o.itemsTotal, o.discount, o.shippingFee, o.total, o.couponCode], [5500, 800, 0, 4700, 'SAVE20']);
    });

    it('an order for another total than the customer saw is refused, and costs nothing', async () => {
      await makeCode();
      await Product.updateOne({ _id: products.phone }, { price: 6000 });
      for (const extra of [{ ...withCode, expectedTotal: 4000 }, { expectedTotal: 5000 }]) {
        const res = await tryOrder({ phone: 1 }, extra);
        assert.deepEqual(refusal(res).slice(0, 2), [409, 'PRICE_CHANGED']);
        assert.deepEqual(res.body.prices, [{ productId: products.phone, price: 6000 }]);
      }
      assert.deepEqual([await used(), await stockOf('phone'), await Order.countDocuments()], [[0, 0], STOCK, 0]);
      assert.equal((await order({ phone: 1 }, { ...withCode, expectedTotal: 4800 })).total, 4800);
    });
  });

  describe('when a code is refused', () => {
    it('unknown, switched off, not started, over', async () => {
      assert.deepEqual(refusal(await check({ phone: 1 }, 'NOPE')), [404, 'COUPON_INVALID', 'Invalid coupon code.']);
      const { id } = await makeCode({ startDate: dayFromNow(0), endDate: dayFromNow(0) });
      await quote({ phone: 1 }); // the first and the last day count
      const save = (extra: object) => ok('put', `/admin/promo-codes/${id}`, 'admin', { ...FORM, ...extra });
      await save({ enabled: false });
      assert.deepEqual(refusal(await check({ phone: 1 })).slice(0, 2), [409, 'COUPON_DISABLED']);
      await save({ startDate: dayFromNow(3) });
      assert.deepEqual(refusal(await check({ phone: 1 })).slice(0, 2), [409, 'COUPON_NOT_STARTED']);
      await save({ endDate: dayFromNow(-1) });
      assert.deepEqual(refusal(await check({ phone: 1 })).slice(0, 2), [409, 'COUPON_EXPIRED']);
      assert.equal((await tryOrder({ phone: 1 }, withCode)).body.code, 'COUPON_EXPIRED');
      assert.deepEqual([await stockOf('phone'), await Order.countDocuments()], [STOCK, 0]);
    });

    it('too small an order; first orders only', async () => {
      await makeCode({ minPurchase: 1000, newCustomersOnly: true });
      assert.deepEqual(refusal(await check({ case: 1 })), [409, 'COUPON_MIN_PURCHASE', 'Minimum purchase amount of ৳1,000 is required.']);
      const first = await order({ mug: 1 });
      assert.deepEqual(refusal(await check({ phone: 1 })).slice(0, 2), [409, 'COUPON_NOT_ELIGIBLE']);
      await cancel(first.id);
      await quote({ phone: 1 });
    });

    it('used as often as allowed: by this customer, or by everyone', async () => {
      const { id } = await makeCode({ usageLimit: 3, perCustomerLimit: 2 });
      await order({ phone: 1 }, withCode);
      await order({ phone: 1 }, withCode);
      assert.deepEqual(refusal(await tryOrder({ phone: 1 }, withCode)), [409, 'COUPON_USED', 'You have already used this coupon 2 times, which is the maximum.']);
      await order({ phone: 1 }, withCode, 'karim');
      assert.deepEqual(refusal(await tryOrder({ phone: 1 }, withCode, 'c1')), [409, 'COUPON_USED_UP', 'This coupon has reached its usage limit.']);
      assert.deepEqual([await used(), await stockOf('phone')], [[3, 3], STOCK - 3]);
      assert.equal((await ok('get', `/admin/promo-codes/${id}`, 'admin')).promoCode.state, 'used_up');
    });

    it('without a sign-in', async () => {
      await makeCode();
      assert.equal((await call('post', '/coupons/validate', undefined, { code: 'SAVE20', items: lines({ phone: 1 }) })).status, 401);
    });
  });

  describe('many at once', () => {
    it('never more uses than the limit of everyone', async () => {
      await makeCode({ usageLimit: 3 });
      const results = await Promise.all(CUSTOMERS.map((who) => tryOrder({ phone: 1 }, withCode, who)));
      assert.deepEqual(results.map((r) => r.status).sort(), [201, 201, 201, 409, 409, 409], JSON.stringify(results.map((r) => r.body.code)));
      assert.deepEqual([await used(), await stockOf('phone'), await Order.countDocuments()], [[3, 3], STOCK - 3, 3]);
    });

    it('never more uses than the limit of a customer', async () => {
      await makeCode({ perCustomerLimit: 2 });
      const results = await Promise.all(Array.from({ length: 6 }, () => tryOrder({ phone: 1 }, withCode)));
      assert.deepEqual(results.map((r) => r.status).sort(), [201, 201, 409, 409, 409, 409], JSON.stringify(results.map((r) => r.body.code)));
      assert.deepEqual([await used(), await stockOf('phone'), await Order.countDocuments()], [[2, 2], STOCK - 2, 2]);
    });

    it('the same order sent three times is one order and one use', async () => {
      await makeCode();
      const requestId = crypto.randomUUID();
      const results = await Promise.all([1, 2, 3].map(() => tryOrder({ phone: 1 }, { ...withCode, requestId })));
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 200, 201], JSON.stringify(results.map((r) => r.body.message)));
      assert.deepEqual([await used(), await stockOf('phone'), await Order.countDocuments()], [[1, 1], STOCK - 1, 1]);
    });
  });

  describe('giving a use back', () => {
    it('checking a code or removing it uses nothing', async () => {
      await makeCode();
      for (let i = 0; i < 3; i++) await quote({ phone: 1 });
      assert.equal((await order({ phone: 1 })).total, 5000);
      assert.deepEqual(await used(), [0, 0]);
    });

    it('an order that can’t be saved', async () => {
      await makeCode();
      const create = mock.method(Order, 'create', async () => {
        throw new Error('database is down');
      });
      try {
        assert.equal((await tryOrder({ phone: 1 }, withCode)).status, 500);
      } finally {
        create.mock.restore();
      }
      assert.deepEqual([await used(), await stockOf('phone')], [[0, 0], STOCK]);
      await order({ phone: 1 }, withCode);
    });

    it('cancelling all of the order, not a part of it', async () => {
      await makeCode();
      const o = await order({ phone: 1, novel: 1 }, withCode);
      await cancel(o.id, { novel: 1 });
      assert.deepEqual(await used(), [1, 1]);
      await cancel(o.id);
      assert.deepEqual(await used(), [0, 0]);
      await order({ phone: 1 }, withCode);
      assert.deepEqual(await used(), [1, 1]);
    });

    it('cancelling gives back the discount of the cancelled products only', async () => {
      await makeCode({ categories: [categories.phones] });
      const o = await order({ phone: 1, case: 1, novel: 2, mug: 1 }, withCode);
      assert.deepEqual([o.discount, o.total], [1080, 5520]);
      // The novels and the mug were sold at full price, the case with 20% off.
      assert.equal((await cancel(o.id, { novel: 1 })).order.total, 5020);
      assert.equal((await cancel(o.id, { case: 1 })).order.total, 4700);
      assert.equal((await cancel(o.id, { mug: 1 })).order.total, 4500);
      assert.equal((await cancel(o.id, { novel: 1 })).order.total, 4000);
    });

    if (!transactions) {
      it('uses left behind by a crash don’t count', async () => {
        const { id } = await makeCode({ usageLimit: 1 });
        await Coupon.updateOne({ _id: id }, { usedCount: 1 });
        const lost = { coupon: id, user: ids.rahim, order: new mongoose.Types.ObjectId(), slot: 0, discount: 1 };
        await CouponUsage.create({ ...lost, usedAt: new Date() });
        assert.equal((await check({ phone: 1 })).status, 409, 'the order may still be on its way');
        await CouponUsage.updateMany({}, { usedAt: new Date(Date.now() - 600_000) });
        await order({ phone: 1 }, withCode);
        assert.deepEqual(await used(), [1, 1]);
      });
    }
  });

  describe('admins', () => {
    it('only they can see or change codes', async () => {
      const { id } = await makeCode();
      const routes: [Parameters<typeof call>[0], string, object?][] = [
        ['get', ''],
        ['post', '', FORM],
        ['get', `/${id}`],
        ['put', `/${id}`, FORM],
        ['delete', `/${id}`],
        ['patch', `/${id}/status`, { enabled: false }],
        ['get', `/${id}/analytics`],
        ['get', '/analytics'],
      ];
      for (const who of ['rahim', 'gadget', undefined] as const) {
        for (const [method, url, body] of routes) {
          assert.equal((await call(method, `/admin/promo-codes${url}`, who, body)).status, who ? 403 : 401, `${who} ${method} ${url}`);
        }
      }
      assert.equal((await Coupon.findById(id))!.status, 'active');
    });

    it('rules that make no sense are refused, each at its field', async () => {
      const bad: [object, string][] = [
        [{ code: 'A!' }, 'code'],
        [{ code: 'WELCOME-20' }, 'code'],
        [{ type: 'gift' }, 'type'],
        [{ value: 0 }, 'value'],
        [{ value: 101 }, 'value'],
        [{ value: 1.5 }, 'value'],
        [{ type: 'fixed', value: -5 }, 'value'],
        [{ maxDiscount: 0 }, 'maxDiscount'],
        [{ minPurchase: -1 }, 'minPurchase'],
        [{ usageLimit: 0 }, 'usageLimit'],
        [{ perCustomerLimit: '1' }, 'perCustomerLimit'],
        [{ startDate: '2026-13-01' }, 'startDate'],
        [{ startDate: '2026-05-02', endDate: '2026-05-01' }, 'endDate'],
        [{ usedCount: 0 }, 'usedCount'],
        [{ products: ['x'] }, 'products'],
        [{ categories: [String(new mongoose.Types.ObjectId())] }, 'categories'],
        [{ sellers: [String(new mongoose.Types.ObjectId())] }, 'sellers'],
        [{ sellers: [ids.rahim] }, 'sellers'],
        [{ sellers: { $gt: '' } }, 'sellers'],
      ];
      for (const [extra, field] of bad) {
        const res = await call('post', '/admin/promo-codes', 'admin', { ...FORM, ...extra });
        assert.equal(res.status, 400, JSON.stringify(extra));
        assert.deepEqual(Object.keys(res.body.errors).map((k) => k.split('.')[0]), [field], JSON.stringify(res.body.errors));
      }
      assert.equal(await Coupon.countDocuments(), 0);
    });

    it('one code exists once, next to the welcome coupons too', async () => {
      await makeCode();
      assert.equal((await call('post', '/admin/promo-codes', 'admin', { ...FORM, code: 'save20' })).status, 409);
      const welcome = (await issueWelcomeCoupon(ids.rahim))!;
      assert.equal((await quote({ phone: 1 }, welcome.code)).discount, 500);
      assert.equal((await ok('get', '/admin/coupons', 'admin')).total, 1, 'the list of welcome coupons has no promo codes');
      assert.equal((await ok('get', '/admin/promo-codes', 'admin')).total, 1);
      assert.equal((await ok('get', '/coupons/my-coupons', 'rahim')).coupons.length, 1);
      assert.equal((await call('get', `/admin/promo-codes/${welcome._id}`, 'admin')).status, 404);
    });

    it('editing, switching off and on, deleting', async () => {
      const { id } = await makeCode();
      const url = `/admin/promo-codes/${id}`;
      const saved = (await ok('put', url, 'admin', { ...FORM, code: 'eid-25', value: 25, endDate: '2099-01-31', categories: [categories.books] })).promoCode;
      assert.deepEqual([saved.code, saved.value, saved.expiresAt, saved.categories[0].name], ['EID-25', 25, '2099-01-31T17:59:59.999Z', 'books']);
      await ok('patch', `${url}/status`, 'admin', { enabled: false });
      assert.equal((await check({ novel: 1 }, 'EID-25')).body.code, 'COUPON_DISABLED');
      await ok('patch', `${url}/status`, 'admin', { enabled: true });
      await ok('delete', url, 'admin');
      assert.equal((await call('delete', url, 'admin')).status, 404);
    });

    it('a used code keeps its name and can’t be deleted, and old orders keep their discount', async () => {
      const { id } = await makeCode();
      const url = `/admin/promo-codes/${id}`;
      const o = await order({ phone: 1 }, withCode);
      await order({ phone: 1 }, withCode, 'karim');
      assert.equal((await call('delete', url, 'admin')).status, 409);
      assert.equal((await call('put', url, 'admin', { ...FORM, code: 'OTHER' })).status, 409);
      assert.deepEqual(Object.keys((await call('put', url, 'admin', { ...FORM, usageLimit: 1 })).body.errors), ['usageLimit']);
      await ok('put', url, 'admin', { ...FORM, value: 50 });
      assert.equal((await ok('get', `/orders/${o.id}`, 'rahim')).order.discount, 1000);
      assert.deepEqual(await used(), [2, 2], 'editing leaves the count alone');
    });

    it('the shops of a code are named, and one that was rejected later may stay', async () => {
      const { id, sellers } = await makeCode({ sellers: [ids.gadget] });
      assert.deepEqual(sellers, [{ id: ids.gadget, shopName: 'Gadget House' }]);
      await User.updateOne({ _id: ids.gadget }, { 'seller.status': 'rejected' });
      try {
        assert.equal((await ok('put', `/admin/promo-codes/${id}`, 'admin', { ...FORM, value: 30, sellers: [ids.gadget, ids.books] })).promoCode.sellers.length, 2);
        const res = await call('post', '/admin/promo-codes', 'admin', { ...FORM, code: 'OTHER', sellers: [ids.gadget] });
        assert.deepEqual([res.status, Object.keys(res.body.errors)], [400, ['sellers']]);
      } finally {
        await User.updateOne({ _id: ids.gadget }, { 'seller.status': 'approved' });
      }
    });

    it('an order keeps the coupon as it was', async () => {
      const { id } = await makeCode({ maxDiscount: 800, categories: [categories.phones] });
      const o = await order({ phone: 1, novel: 1 }, withCode);
      const was = { couponId: id, type: 'percentage', value: 20, maxDiscount: 800, eligibleSubtotal: 5000 };
      assert.deepEqual(o.coupon, was);
      await ok('put', `/admin/promo-codes/${id}`, 'admin', { ...FORM, type: 'fixed', value: 10, enabled: false });
      await Order.updateOne({ _id: o.id }, { $set: { 'coupon.value': 99 } });
      const now: OrderJson = (await ok('get', `/orders/${o.id}`, 'rahim')).order;
      assert.deepEqual([now.coupon, now.couponCode, now.discount, now.total], [was, 'SAVE20', 800, 4700]);
      assert.ok(!('coupon' in (await order({ phone: 1 }))));
      const welcome = (await issueWelcomeCoupon(ids.karim))!;
      assert.equal((await order({ phone: 1 }, { couponCode: welcome.code }, 'karim')).coupon!.couponId, String(welcome._id));
    });

    it('sees all codes together, the most used first', async () => {
      const overview = async () => (await ok('get', '/admin/promo-codes/analytics', 'admin')).overview;
      assert.deepEqual(await overview(), { totalCodes: 0, activeCodes: 0, expiredCodes: 0, orders: 0, totalDiscount: 0, topCodes: [] });
      const few = await makeCode();
      const many = await makeCode({ code: 'MANY', type: 'fixed', value: 100, perCustomerLimit: null });
      await makeCode({ code: 'OVER', endDate: dayFromNow(-2) });
      await makeCode({ code: 'OFFLINE', enabled: false });
      await issueWelcomeCoupon(ids.rahim);
      await order({ phone: 1 }, withCode);
      for (const who of ['rahim', 'rahim', 'karim'] as const) await order({ phone: 1 }, { couponCode: 'MANY' }, who);
      const top = [
        { id: many.id, code: 'MANY', state: 'active', orders: 3, totalDiscount: 300 },
        { id: few.id, code: 'SAVE20', state: 'active', orders: 1, totalDiscount: 1000 },
      ];
      assert.deepEqual(await overview(), { totalCodes: 4, activeCodes: 2, expiredCodes: 1, orders: 4, totalDiscount: 1300, topCodes: top });
      await cancel((await Order.findOne({ couponCode: 'SAVE20' }))!.id);
      assert.deepEqual([(await overview()).orders, (await overview()).totalDiscount], [3, 300]);
    });

    it('lists and searches by state, and shows who used a code', async () => {
      const { id } = await makeCode({ description: 'Eid offer', usageLimit: 2, perCustomerLimit: null });
      await makeCode({ code: 'LATER', startDate: dayFromNow(5) });
      await makeCode({ code: 'OVER', endDate: dayFromNow(-2) });
      await makeCode({ code: 'OFFLINE', enabled: false });
      const a = await order({ phone: 1 }, withCode);
      const list = (query = '') => ok('get', `/admin/promo-codes${query}`, 'admin');
      assert.deepEqual((await list()).counts, { all: 4, active: 1, scheduled: 1, used_up: 0, expired: 1, disabled: 1 });
      await order({ case: 1 }, withCode);
      for (const [state, code] of Object.entries({ used_up: 'SAVE20', scheduled: 'LATER', expired: 'OVER', disabled: 'OFFLINE' })) {
        const { promoCodes } = await list(`?status=${state}`);
        assert.deepEqual(promoCodes.map((c: PromoCode) => [c.code, c.state]), [[code, state]]);
      }
      assert.equal((await list('?search=eid')).total, 1);
      assert.equal((await list('?search=.*')).total, 0);

      const { stats, usages } = await ok('get', `/admin/promo-codes/${id}/analytics`, 'admin');
      assert.deepEqual(stats, { orders: 2, customers: 1, totalDiscount: 1080, orderValue: 4380 });
      assert.deepEqual([usages[1].order.orderNumber, usages[1].discount, usages[1].customer.email], [a.orderNumber, 1000, 'rahim@example.com']);
    });
  });

  describe('the note to the seller', () => {
    // HTML tags are removed (docs/SECURITY.md); everything else is kept as written.
    const SENT = 'Please pack it carefully.\nCall me <b>before</b> delivery & ring twice.';
    const NOTE = 'Please pack it carefully.\nCall me before delivery & ring twice.';

    it('is optional', async () => {
      for (const extra of [{}, { sellerNote: '' }, { sellerNote: ' \n ' }]) assert.equal((await order({ mug: 1 }, extra)).sellerNote, null);
    });

    it('is kept as written without HTML tags, for the customer, the sellers of the order and admins', async () => {
      const o = await order({ phone: 1, novel: 1 }, { sellerNote: `  ${SENT.replace('\n', '\r\n')}\u0000‮ ` });
      assert.equal(o.sellerNote, NOTE);
      assert.equal((await Order.findById(o.id).lean())!.sellerNote, NOTE);
      for (const who of ['rahim', 'admin'] as const) assert.equal((await ok('get', `/orders/${o.id}`, who)).order.sellerNote, NOTE);
      for (const who of ['gadget', 'books'] as const) {
        const details: SellerOrderDetails = (await ok('get', `/seller/orders/${o.id}`, who)).order;
        assert.equal(details.customerNote, NOTE);
        const [row] = (await ok('get', '/seller/orders', who)).orders;
        assert.deepEqual([row.hasNote, 'customerNote' in row, 'sellerNote' in row], [true, false, false]);
      }
    });

    it('is in the list of notes of the sellers in the order, with their own products only', async () => {
      const notesOf = (who: Who, query = '') => ok('get', `/seller/order-notes${query}`, who);
      assert.deepEqual([(await notesOf('gadget')).notes, (await notesOf('gadget')).counts], [[], { all: 0, open: 0 }]);
      const both = await order({ phone: 1, novel: 1 }, { sellerNote: SENT });
      const second = await order({ case: 2 }, { sellerNote: 'Gift wrap (blue) please' }, 'karim');
      await order({ phone: 1 }); // without a note

      const { notes, counts, total } = await notesOf('gadget');
      assert.deepEqual([notes.map((n: SellerOrderNote) => n.note), total, counts], [['Gift wrap (blue) please', NOTE], 2, { all: 2, open: 2 }]);
      const [, n] = notes as SellerOrderNote[];
      assert.deepEqual([n.id, n.orderNumber, n.customerName, n.status, n.items.map((i) => i.title)], [both.id, both.orderNumber, 'rahim Ahmed', 'pending', ['phone']]);
      assert.deepEqual(Object.keys(n).sort(), ['createdAt', 'customerAvatar', 'customerName', 'id', 'items', 'note', 'orderNumber', 'status']);
      const books = await notesOf('books');
      assert.deepEqual([books.total, books.notes[0].items.map((i: { title: string }) => i.title)], [1, ['novel']]);
      assert.ok(!JSON.stringify(books).includes('Gift wrap'));

      for (const [text, found] of [['(BLUE)', 1], ['karim', 1], [both.orderNumber, 1], ['novel', 0], ['.*', 0]] as const) {
        assert.equal((await notesOf('gadget', `?search=${encodeURIComponent(text)}`)).total, found, text);
      }
      const page2 = await notesOf('gadget', '?limit=1&page=2');
      assert.deepEqual([page2.notes.length, page2.notes[0].id, page2.pages], [1, both.id, 2]);

      await cancel(second.id, undefined, 'karim');
      const open = await notesOf('gadget', '?status=open');
      assert.deepEqual([open.notes.map((x: SellerOrderNote) => x.id), open.counts], [[both.id], { all: 2, open: 1 }]);
      for (const [who, status] of [['rahim', 403], ['admin', 403], [undefined, 401]] as const) assert.equal((await call('get', '/seller/order-notes', who)).status, status);
      assert.equal((await call('get', '/seller/order-notes?status=x', 'gadget')).status, 400);
    });

    it('is closed to everyone else', async () => {
      const o = await order({ phone: 1 }, { sellerNote: SENT });
      const strangers: [string, Who | undefined, number][] = [
        [`/orders/${o.id}`, 'karim', 404],
        [`/seller/orders/${o.id}`, 'books', 404],
        [`/seller/orders/${o.id}`, 'rahim', 403],
        [`/orders/${o.id}`, undefined, 401],
      ];
      for (const [url, who, status] of strangers) {
        const res = await call('get', url, who);
        assert.equal(res.status, status);
        assert.ok(!res.text.includes('Please pack'));
      }
    });

    it('has at most 500 characters', async () => {
      assert.equal((await order({ mug: 1 }, { sellerNote: 'x'.repeat(500) })).sellerNote!.length, 500);
      const res = await tryOrder({ mug: 1 }, { sellerNote: 'x'.repeat(501) });
      assert.deepEqual([res.status, Object.keys(res.body.errors)], [400, ['sellerNote']]);
      assert.equal((await tryOrder({ mug: 1 }, { sellerNote: { $gt: '' } })).status, 400);
    });

    it('can’t be changed by anyone, and stays after a cancellation', async () => {
      const o = await order({ phone: 1 }, { sellerNote: SENT });
      const forged = await call('patch', `/seller/orders/${o.id}/status`, 'gadget', { status: 'confirmed', sellerNote: 'changed', customerNote: 'changed' });
      assert.equal(forged.status, 400);
      await Order.updateOne({ _id: o.id }, { $set: { sellerNote: 'changed' } });
      await ok('patch', `/seller/orders/${o.id}/status`, 'gadget', { status: 'confirmed' });
      await cancel(o.id);
      assert.equal((await ok('get', `/seller/orders/${o.id}`, 'gadget')).order.customerNote, NOTE);
    });

    it('orders from before have none', async () => {
      const o = await order({ phone: 1 });
      await Order.collection.updateOne({ _id: new mongoose.Types.ObjectId(o.id) }, { $unset: { sellerNote: 1, shippingDiscount: 1 } });
      const old = (await ok('get', `/orders/${o.id}`, 'rahim')).order;
      assert.deepEqual([old.sellerNote, old.shippingDiscount], [null, 0]);
      assert.equal((await ok('get', `/seller/orders/${o.id}`, 'gadget')).order.customerNote, null);
    });

    it('is in the confirmation email, as text', async () => {
      const o = await order({ mug: 1 }, { sellerNote: SENT });
      let job;
      for (let i = 0; i < 200 && !job; i++) {
        job = await EmailJob.findOne({ template: 'orderConfirmation' }).lean();
        if (!job) await new Promise((r) => setTimeout(r, 10));
      }
      const mail = renderEmail('orderConfirmation', job!.data as never);
      assert.ok(mail.text.includes(o.orderNumber) && mail.text.includes(NOTE));
      assert.ok(mail.html.includes('Call me before delivery &amp; ring twice') && !mail.html.includes('<b>before'));
    });
  });
};

describe('with transactions, as on Atlas', () => suite(true));
describe('without transactions', () => suite(false));
