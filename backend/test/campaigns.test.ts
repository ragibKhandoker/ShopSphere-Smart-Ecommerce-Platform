// Flash sales and campaigns (docs/CAMPAIGNS.md): admins plan campaigns; the server's clock decides when their
// prices apply; checkout charges the campaign price, takes campaign stock and per-customer limits atomically and
// gives them back on cancellation; paused, cancelled and finished campaigns give no discount.
//
//   npm test
//
// In-memory MongoDB.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

const MANY = '100000';
Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: MANY,
  LOGIN_GUESS_DAILY_LIMIT: MANY,
  RATE_LIMIT_MAX_REQUESTS: MANY,
  CAMPAIGN_WRITE_RATE_LIMIT: MANY,
  CART_PRICES_RATE_LIMIT: MANY,
  COUPON_CHECK_RATE_LIMIT: MANY,
  ORDER_PLACE_RATE_LIMIT: MANY,
  ORDER_CANCEL_RATE_LIMIT: MANY,
  CAMPAIGN_CACHE_SECONDS: '0',
});
for (const name of ['CLIENT_URL', 'JWT_SECRET', 'RATE_LIMIT_STORE', 'CAMPAIGN_CRON_SECRET']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Order } = await import('../src/models/Order.ts');
const { default: Campaign } = await import('../src/models/Campaign.ts');
const { default: CampaignProduct } = await import('../src/models/CampaignProduct.ts');
const { default: CampaignPurchase } = await import('../src/models/CampaignPurchase.ts');
const { default: AuditLog } = await import('../src/models/AuditLog.ts');
const { campaignsChanged } = await import('../src/services/campaigns.ts');
const { runCampaignSchedule } = await import('../src/services/campaignScheduler.ts');
const { issueWelcomeCoupon } = await import('../src/services/coupons.ts');

// ---------- Helpers ----------

const PASSWORD = 'Secret123';
const tokens = { admin: '', rahim: '', karim: '', sumi: '', seller: '' };
type Who = keyof typeof tokens;
const ids = {} as Record<Who, mongoose.Types.ObjectId>;
const addresses = {} as Record<Who, string>;
type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

const call = (method: Method, url: string, who?: Who) => {
  const req = request(app)[method](`/api/v1${url}`).set('X-Requested-With', 'XMLHttpRequest');
  return who ? req.set('Authorization', `Bearer ${tokens[who]}`) : req;
};
const send = (method: Method, url: string, who?: Who, body?: object) => {
  const req = call(method, url, who);
  return body ? req.send(body) : req;
};
const ok = async (method: Method, url: string, who?: Who, body?: object) => {
  const res = await send(method, url, who, body);
  assert.ok(res.status < 300, `${method} ${url}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
const refused = async (status: number, code: string, method: Method, url: string, who?: Who, body?: object) => {
  const res = await send(method, url, who, body);
  assert.deepEqual([res.status, res.body.code, res.body.success], [status, code, false], JSON.stringify(res.body));
  return res.body;
};

const people: Record<Who, Record<string, unknown>> = {
  admin: { name: 'Admin User', role: 'admin' },
  rahim: { name: 'Rahim Ahmed' },
  karim: { name: 'Karim' },
  sumi: { name: 'Sumi Akter' },
  seller: { name: 'Sam Seller', phone: '01711111111', role: 'seller', seller: { shopName: 'Gadget House', slug: 'gadget-house', businessType: 'individual', status: 'approved', appliedAt: new Date() } },
};

const HOUR = 3_600_000;
const iso = (ms: number) => new Date(Date.now() + ms).toISOString();

let mongod: MongoMemoryServer;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([User, Product, Order, Campaign, CampaignProduct, CampaignPurchase].map((m) => (m as unknown as mongoose.Model<unknown>).init()));
  for (const who of Object.keys(people) as Who[]) {
    const user = await User.create({
      email: `${who}@example.com`,
      password: PASSWORD,
      isEmailVerified: true,
      addresses: [{ fullName: 'Test Person', phone: '+8801712345678', street: 'House 12, Road 5', city: 'Dhaka', state: 'Dhaka', postalCode: '1212', country: 'Bangladesh', isDefault: true }],
      ...people[who],
    });
    ids[who] = user._id as mongoose.Types.ObjectId;
    addresses[who] = String((user as unknown as { addresses: { _id: unknown }[] }).addresses[0]._id);
    const res = await request(app).post('/api/v1/auth/login').send({ email: `${who}@example.com`, password: PASSWORD });
    tokens[who] = res.body.data.accessToken;
  }
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});

type Doc = { _id: mongoose.Types.ObjectId };
let headphones: Doc;
let speaker: Doc;
let watch: Doc;
let draftProduct: Doc;
beforeEach(async () => {
  await Promise.all([Product, Order, Campaign, CampaignProduct, CampaignPurchase].map((m) => (m as unknown as mongoose.Model<unknown>).deleteMany({})));
  await AuditLog.collection.deleteMany({});
  campaignsChanged();
  const make = (title: string, price: number, stock: number, extra: object = {}) =>
    Product.create({ title, brand: 'Sonic', category: 'audio', price, stock, image: 'https://example.com/p.jpg', ...extra });
  headphones = await make('Wireless Headphones', 3000, 100);
  speaker = await make('Bluetooth Speaker', 5000, 100);
  watch = await make('Smart Watch', 2000, 3, { oldPrice: 2500 });
  draftProduct = await make('Secret Product', 1000, 5, { status: 'draft' });
});

interface Line {
  productId: string;
  discountType: 'percentage' | 'fixed_amount' | 'fixed_price';
  discountValue: number;
  allocatedStock?: number | null;
  maxPerCustomer?: number | null;
}
const line = (p: Doc, discountType: Line['discountType'], discountValue: number, extra: Partial<Line> = {}): Line => ({
  productId: String(p._id),
  discountType,
  discountValue,
  ...extra,
});
const campaignBody = (over: Record<string, unknown> = {}) => ({
  name: 'Winter Mega Flash Sale',
  description: 'Enjoy exclusive discounts on selected products.',
  type: 'flash_sale',
  startAt: iso(HOUR),
  endAt: iso(13 * HOUR),
  status: 'scheduled',
  products: [line(headphones, 'percentage', 30, { allocatedStock: 30 })],
  ...over,
});
const create = async (over: Record<string, unknown> = {}) => (await ok('post', '/admin/campaigns', 'admin', campaignBody(over))).campaign;

/** As if its start had come: the window is moved on both the campaign and its products (no waiting). */
const startNow = async (id: string, endInMs = 2 * HOUR) => {
  const set = { startAt: new Date(Date.now() - 1000), endAt: new Date(Date.now() + endInMs) };
  await Campaign.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: set });
  await CampaignProduct.collection.updateMany({ campaign: new mongoose.Types.ObjectId(id) }, { $set: set });
  campaignsChanged();
};
/** As if its end had passed. */
const endNow = async (id: string) => {
  const set = { startAt: new Date(Date.now() - 2 * HOUR), endAt: new Date(Date.now() - 1000) };
  await Campaign.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: set });
  await CampaignProduct.collection.updateMany({ campaign: new mongoose.Types.ObjectId(id) }, { $set: set });
  campaignsChanged();
};

const productPage = async (p: Doc) => ok('get', `/products/${p._id}`);
const order = (who: Who, items: [Doc, number][], extra: object = {}) =>
  send('post', '/orders', who, { items: items.map(([p, quantity]) => ({ productId: String(p._id), quantity })), addressId: addresses[who], paymentMethod: 'cod', ...extra });
const placed = async (who: Who, items: [Doc, number][], extra: object = {}) => {
  const res = await order(who, items, extra);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.order;
};
const lineOf = async (campaignId: string, p: Doc) => (await CampaignProduct.findOne({ campaign: campaignId, product: p._id }).lean())!;

// ---------- Admin: creating and validating ----------

describe('admin creates campaigns', () => {
  it('creates a scheduled campaign; prices are worked out on the server', async () => {
    const c = await create({
      products: [line(headphones, 'percentage', 30, { allocatedStock: 30, maxPerCustomer: 2 }), line(speaker, 'fixed_amount', 1500), line(watch, 'fixed_price', 1499)],
    });
    assert.equal(c.status, 'scheduled');
    assert.equal(c.slug, 'winter-mega-flash-sale');
    assert.equal(c.productCount, 3);
    assert.deepEqual(
      c.products.map((p: { title: string; campaignPrice: number; discount: number }) => [p.title, p.campaignPrice, p.discount]),
      [['Wireless Headphones', 2100, 30], ['Bluetooth Speaker', 3500, 30], ['Smart Watch', 1499, 25]],
    );
    assert.equal(c.history[0].status, 'scheduled');
    assert.equal(c.createdBy, 'Admin User');
    const log = await AuditLog.findOne({ action: 'campaign.created' }).lean();
    assert.ok(log);
  });

  it('saves drafts, which are never shown to customers', async () => {
    const c = await create({ status: 'draft', products: [] });
    assert.equal(c.status, 'draft');
    const overview = await ok('get', '/campaigns');
    assert.deepEqual([overview.active.length, overview.upcoming.length], [0, 0]);
    await refused(404, 'CAMPAIGN_NOT_FOUND', 'get', `/campaigns/${c.slug}`);
  });

  it('refuses invalid dates, discounts, stock and products', async () => {
    const bad = async (over: Record<string, unknown>, field: string) => {
      const body = await refused(400, 'VALIDATION_ERROR', 'post', '/admin/campaigns', 'admin', campaignBody(over));
      assert.ok(Object.keys(body.errors).some((k) => k.startsWith(field)), JSON.stringify(body.errors));
    };
    await bad({ endAt: iso(HOUR / 2) }, 'endAt');
    await bad({ startAt: iso(-3 * HOUR), endAt: iso(-HOUR) }, 'endAt');
    await bad({ startAt: 'tomorrow' }, 'startAt');
    await bad({ endAt: iso(100 * 24 * HOUR) }, 'endAt');
    await bad({ products: [line(headphones, 'percentage', 100)] }, 'products.0');
    await bad({ products: [line(headphones, 'percentage', -5)] }, 'products.0');
    await bad({ products: [line(headphones, 'fixed_price', 3000)] }, 'products.0');
    await bad({ products: [line(headphones, 'fixed_amount', 3500)] }, 'products.0');
    await bad({ products: [line(watch, 'percentage', 10, { allocatedStock: 4 })] }, 'products.0');
    await bad({ products: [line(headphones, 'percentage', 10, { maxPerCustomer: 0 })] }, 'products.0');
    await bad({ products: [line(headphones, 'percentage', 10), line(headphones, 'percentage', 20)] }, 'products');
    await bad({ products: [line(draftProduct, 'percentage', 10)] }, 'products.0');
    await bad({ products: [] }, 'products');
    await bad({ name: '' }, 'name');
    await bad({ type: 'mega' }, 'type');
  });

  it('never accepts a price from the request, nor operators', async () => {
    const withPrice = campaignBody({ products: [{ ...line(headphones, 'percentage', 30), campaignPrice: 1 }] });
    await refused(400, 'VALIDATION_ERROR', 'post', '/admin/campaigns', 'admin', withPrice);
    const injected = campaignBody({ products: [{ ...line(headphones, 'percentage', 30), productId: { $gt: '' } }] });
    const res = await send('post', '/admin/campaigns', 'admin', injected);
    assert.equal(res.status, 400);
    assert.equal(await Campaign.countDocuments(), 0);
  });

  it('refuses a product that another campaign has at the same time', async () => {
    await create();
    const body = await refused(409, 'CAMPAIGN_OVERLAP', 'post', '/admin/campaigns', 'admin', campaignBody({ name: 'Second Sale' }));
    assert.equal(body.productId, String(headphones._id));
    // A draft may overlap; later, without overlap, it can be scheduled.
    await create({ name: 'Draft Sale', status: 'draft' });
    await create({ name: 'Later Sale', startAt: iso(20 * HOUR), endAt: iso(30 * HOUR) });
  });

  it('only admins reach the admin API', async () => {
    const c = await create();
    await refused(401, 'NO_TOKEN', 'get', '/admin/campaigns');
    for (const who of ['rahim', 'seller'] as Who[]) {
      await refused(403, 'FORBIDDEN', 'get', '/admin/campaigns', who);
      await refused(403, 'FORBIDDEN', 'post', '/admin/campaigns', who, campaignBody({ name: 'Mine' }));
      await refused(403, 'FORBIDDEN', 'patch', `/admin/campaigns/${c.id}/pause`, who);
      await refused(403, 'FORBIDDEN', 'delete', `/admin/campaigns/${c.id}`, who);
    }
    await refused(404, 'CAMPAIGN_NOT_FOUND', 'get', '/admin/campaigns/not-an-id', 'admin');
  });
});

// ---------- Schedule and prices ----------

describe('schedule and prices', () => {
  it('an upcoming campaign is listed with its countdown data; prices stay regular until it starts', async () => {
    const c = await create();
    const overview = await ok('get', '/campaigns');
    assert.equal(overview.upcoming.length, 1);
    assert.equal(overview.upcoming[0].status, 'scheduled');
    assert.equal(overview.upcoming[0].maxDiscount, 30);
    assert.ok(overview.serverTime);
    assert.equal(overview.upcoming[0].createdBy, undefined);
    assert.equal((await ok('get', '/campaigns/upcoming')).campaigns.length, 1);
    assert.equal((await ok('get', '/campaigns/active')).campaigns.length, 0);

    const page = await productPage(headphones);
    assert.deepEqual([page.price, page.campaign ?? null], [3000, null]);
    const products = await ok('get', `/campaigns/${c.slug}/products`);
    assert.deepEqual([products.products[0].campaignPrice, products.products[0].product.price, products.products[0].remaining], [2100, 3000, 30]);

    // Ordering now: the regular price.
    const o = await placed('rahim', [[headphones, 1]]);
    assert.deepEqual([o.items[0].price, o.items[0].campaign], [3000, undefined]);
  });

  it('starts at its start time by the server clock, also before the scheduler has run', async () => {
    const c = await create();
    await startNow(c.id);
    const page = await productPage(headphones);
    assert.deepEqual([page.price, page.oldPrice, page.discount, page.campaign.name, page.campaign.remaining], [2100, 3000, 30, 'Winter Mega Flash Sale', 30]);
    assert.equal((await ok('get', `/admin/campaigns/${c.id}`, 'admin')).campaign.status, 'active');
    assert.equal((await Campaign.findById(c.id).lean())!.status, 'scheduled');

    const moved = await runCampaignSchedule();
    assert.deepEqual(moved, { started: 1, completed: 0 });
    const saved = (await Campaign.findById(c.id).lean())!;
    assert.equal(saved.status, 'active');
    assert.equal(saved.history.at(-1)!.note, 'Started on schedule');
    // Again: nothing to do, nothing written twice.
    assert.deepEqual(await runCampaignSchedule(), { started: 0, completed: 0 });
    assert.equal((await Campaign.findById(c.id).lean())!.history.length, saved.history.length);

    // Shown in lists and the active section.
    const list = await ok('get', '/products?search=Wireless');
    assert.equal(list.products[0].price, 2100);
    const overview = await ok('get', '/campaigns');
    assert.deepEqual([overview.active.length, overview.upcoming.length], [1, 0]);
  });

  it('ends at its end time: regular prices again, and the scheduler completes it', async () => {
    const c = await create();
    await startNow(c.id);
    assert.equal((await productPage(headphones)).price, 2100);
    await endNow(c.id);
    const page = await productPage(headphones);
    assert.deepEqual([page.price, page.campaign ?? null], [3000, null]);
    const o = await placed('rahim', [[headphones, 1]]);
    assert.equal(o.items[0].price, 3000);
    assert.deepEqual(await runCampaignSchedule(), { started: 0, completed: 1 });
    assert.equal((await Campaign.findById(c.id).lean())!.status, 'completed');
    assert.equal((await lineOf(c.id, headphones)).live, false);
    await refused(404, 'CAMPAIGN_NOT_FOUND', 'get', `/campaigns/${c.slug}`);
    await refused(409, 'CAMPAIGN_LOCKED', 'put', `/admin/campaigns/${c.id}`, 'admin', campaignBody());
  });

  it('a paused campaign gives no discount; resuming brings it back', async () => {
    const c = await create();
    await startNow(c.id);
    const paused = (await ok('patch', `/admin/campaigns/${c.id}/pause`, 'admin', { note: 'Pricing check' })).campaign;
    assert.equal(paused.status, 'paused');
    assert.equal((await productPage(headphones)).price, 3000);
    const o = await placed('rahim', [[headphones, 1]]);
    assert.equal(o.items[0].price, 3000);
    await refused(409, 'INVALID_TRANSITION', 'patch', `/admin/campaigns/${c.id}/pause`, 'admin');
    await refused(404, 'CAMPAIGN_NOT_FOUND', 'get', `/campaigns/${c.slug}`);

    const resumed = (await ok('patch', `/admin/campaigns/${c.id}/resume`, 'admin')).campaign;
    assert.equal(resumed.status, 'active');
    assert.equal((await productPage(headphones)).price, 2100);
    assert.deepEqual(resumed.history.slice(0, 2).map((h: { status: string }) => h.status), ['active', 'paused']);
  });

  it('a cancelled campaign gives no discount and can’t come back', async () => {
    const c = await create();
    await startNow(c.id);
    await ok('patch', `/admin/campaigns/${c.id}/cancel`, 'admin');
    assert.equal((await productPage(headphones)).price, 3000);
    const o = await placed('rahim', [[headphones, 1]]);
    assert.equal(o.items[0].price, 3000);
    await refused(409, 'INVALID_TRANSITION', 'patch', `/admin/campaigns/${c.id}/resume`, 'admin');
    await refused(409, 'INVALID_TRANSITION', 'patch', `/admin/campaigns/${c.id}/cancel`, 'admin');
  });

  it('a discount that no longer makes the product cheaper is not applied', async () => {
    const c = await create({ products: [line(headphones, 'fixed_price', 2500)] });
    await startNow(c.id);
    assert.equal((await productPage(headphones)).price, 2500);
    // The product's own price was lowered below the campaign price.
    await Product.updateOne({ _id: headphones._id }, { $set: { price: 2400 } });
    const page = await productPage(headphones);
    assert.deepEqual([page.price, page.campaign ?? null], [2400, null]);
  });
});

// ---------- Checkout ----------

describe('checkout', () => {
  it('customers buy at the campaign price; campaign stock goes down; the order remembers the campaign', async () => {
    const c = await create({ products: [line(headphones, 'percentage', 30, { allocatedStock: 30 })] });
    await startNow(c.id);
    const o = await placed('rahim', [[headphones, 2], [speaker, 1]], { expectedTotal: 2 * 2100 + 5000 });
    assert.deepEqual([o.items[0].price, o.items[0].campaign.name, o.items[0].campaign.regularPrice, o.items[1].price, o.items[1].campaign], [2100, 'Winter Mega Flash Sale', 3000, 5000, undefined]);
    assert.equal(o.total, 9200);
    assert.equal(o.items[0].campaign.campaignProduct, undefined);
    assert.equal((await lineOf(c.id, headphones)).soldQuantity, 2);
    assert.equal((await Product.findById(headphones._id).lean())!.stock, 98);
    assert.equal((await productPage(headphones)).campaign.remaining, 28);
  });

  it('the browser can’t set a price, and an old total is refused with the real prices', async () => {
    const c = await create();
    await startNow(c.id);
    const res = await send('post', '/orders', 'rahim', { items: [{ productId: String(headphones._id), quantity: 1, price: 1 }], addressId: addresses.rahim, paymentMethod: 'cod' });
    assert.equal(res.status, 400);
    const refusedOld = await order('rahim', [[headphones, 1]], { expectedTotal: 1000 });
    assert.equal(refusedOld.status, 409);
    assert.equal(refusedOld.body.code, 'PRICE_CHANGED');
    assert.deepEqual(refusedOld.body.prices, [{ productId: String(headphones._id), price: 2100 }]);
    // Nothing was kept from the refused order.
    assert.equal((await lineOf(c.id, headphones)).soldQuantity, 0);
    assert.equal(await CampaignPurchase.countDocuments({ quantity: { $gt: 0 } }), 0);
  });

  it('sold out at the campaign price: regular price; fewer left than asked: refused', async () => {
    const c = await create({ products: [line(headphones, 'percentage', 30, { allocatedStock: 2 })] });
    await startNow(c.id);
    const asked = await order('rahim', [[headphones, 3]]);
    assert.deepEqual([asked.status, asked.body.code], [409, 'CAMPAIGN_STOCK']);
    assert.match(asked.body.message, /Only 2/);
    assert.equal((await Product.findById(headphones._id).lean())!.stock, 100);
    await placed('rahim', [[headphones, 2]], { expectedTotal: 4200 });
    const page = await productPage(headphones);
    assert.deepEqual([page.price, page.campaign.soldOut, page.campaign.remaining], [3000, true, 0]);
    // Still at the campaign price in the browser: refused, with the regular price to show.
    const stale = await order('karim', [[headphones, 1]], { expectedTotal: 2100 });
    assert.deepEqual([stale.status, stale.body.code, stale.body.prices[0].price], [409, 'PRICE_CHANGED', 3000]);
    const regular = await placed('karim', [[headphones, 1]], { expectedTotal: 3000 });
    assert.deepEqual([regular.items[0].price, regular.items[0].campaign], [3000, undefined]);
    assert.equal((await lineOf(c.id, headphones)).soldQuantity, 2);
  });

  it('the limit per customer holds over several orders', async () => {
    const c = await create({ products: [line(headphones, 'percentage', 30, { maxPerCustomer: 2 })] });
    await startNow(c.id);
    const tooMany = await order('rahim', [[headphones, 3]]);
    assert.deepEqual([tooMany.status, tooMany.body.code], [409, 'CAMPAIGN_LIMIT']);
    await placed('rahim', [[headphones, 1]]);
    const prices = await ok('post', '/cart/prices', 'rahim', { items: [{ productId: String(headphones._id), quantity: 1 }] });
    assert.deepEqual([prices.prices[0].price, prices.prices[0].campaignAllowance], [2100, 1]);
    const second = await order('rahim', [[headphones, 2]]);
    assert.deepEqual([second.status, second.body.code], [409, 'CAMPAIGN_LIMIT']);
    assert.match(second.body.message, /1 more/);
    await placed('rahim', [[headphones, 1]]);
    // Used up: the regular price for this customer, the campaign price for others.
    const after = await ok('post', '/cart/prices', 'rahim', { items: [{ productId: String(headphones._id), quantity: 1 }] });
    assert.deepEqual([after.prices[0].price, after.prices[0].campaignAllowance], [3000, 0]);
    const third = await placed('rahim', [[headphones, 1]]);
    assert.equal(third.items[0].price, 3000);
    const other = await placed('karim', [[headphones, 1]]);
    assert.equal(other.items[0].price, 2100);
  });

  it('orders at the same moment never oversell the campaign stock', async () => {
    const c = await create({ products: [line(headphones, 'percentage', 30, { allocatedStock: 3 })] });
    await startNow(c.id);
    const buyers: Who[] = ['rahim', 'karim', 'sumi', 'rahim', 'karim', 'sumi', 'rahim', 'karim'];
    const results = await Promise.all(buyers.map((who) => order(who, [[headphones, 1]])));
    assert.ok(results.every((r) => r.status === 201), JSON.stringify(results.map((r) => r.body.code)));
    const atCampaign = results.filter((r) => r.body.order.items[0].campaign);
    assert.equal(atCampaign.length, 3);
    assert.equal((await lineOf(c.id, headphones)).soldQuantity, 3);
    assert.equal((await Product.findById(headphones._id).lean())!.stock, 100 - buyers.length);
  });

  it('a cancelled order gives back the campaign stock and the customer’s allowance', async () => {
    const c = await create({ products: [line(headphones, 'percentage', 30, { allocatedStock: 5, maxPerCustomer: 2 })] });
    await startNow(c.id);
    const o = await placed('rahim', [[headphones, 2]]);
    assert.equal((await lineOf(c.id, headphones)).soldQuantity, 2);
    await ok('post', `/orders/${o.id}/cancel`, 'rahim', { reason: 'changed_mind' });
    const waitFor = async () => {
      for (let i = 0; i < 50; i++) {
        if ((await lineOf(c.id, headphones)).soldQuantity === 0) return;
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    await waitFor();
    assert.equal((await lineOf(c.id, headphones)).soldQuantity, 0);
    assert.equal((await CampaignPurchase.findOne({ user: ids.rahim }).lean())!.quantity, 0);
    const again = await placed('rahim', [[headphones, 2]]);
    assert.equal(again.items[0].price, 2100);
  });

  it('coupons still work, on top of the campaign price', async () => {
    const c = await create();
    await startNow(c.id);
    const coupon = (await issueWelcomeCoupon(ids.sumi))!;
    const quote = await ok('post', '/coupons/validate', 'sumi', { code: coupon.code, items: [{ productId: String(headphones._id), quantity: 1 }] });
    assert.deepEqual([quote.prices[0].price, quote.itemsTotal, quote.discount], [2100, 2100, 210]);
    const o = await placed('sumi', [[headphones, 1]], { couponCode: coupon.code, expectedTotal: quote.total });
    assert.deepEqual([o.items[0].price, o.discount, o.total], [2100, 210, 1890]);
  });

  it('cart prices tell the campaign, its stock and the regular price', async () => {
    const c = await create({ products: [line(headphones, 'percentage', 30, { allocatedStock: 10 })] });
    await startNow(c.id);
    const res = await ok('post', '/cart/prices', undefined, { items: [{ productId: String(headphones._id), quantity: 1 }, { productId: String(speaker._id), quantity: 1 }] });
    const [h, s] = res.prices;
    assert.deepEqual([h.price, h.regularPrice, h.campaign.remaining, h.campaignAllowance], [2100, 3000, 10, null]);
    assert.deepEqual([s.price, s.campaign], [5000, null]);
    await refused(400, 'VALIDATION_ERROR', 'post', '/cart/prices', undefined, { items: [{ productId: String(headphones._id), quantity: 1, price: 1 }] });
  });
});

// ---------- Admin pages ----------

describe('admin dashboard', () => {
  it('summary cards and performance come from real orders', async () => {
    const live = await create({ products: [line(headphones, 'percentage', 30, { allocatedStock: 10 })] });
    await create({ name: 'Spring Sale', startAt: iso(48 * HOUR), endAt: iso(60 * HOUR), products: [line(speaker, 'percentage', 10)] });
    await create({ name: 'Draft Idea', status: 'draft', products: [] });
    await startNow(live.id);
    await placed('rahim', [[headphones, 2]]);
    await placed('karim', [[headphones, 1], [speaker, 1]]);
    const list = await ok('get', '/admin/campaigns', 'admin');
    assert.deepEqual(list.summary, { total: 3, active: 1, scheduled: 1, completed: 0, revenue: 6300, orders: 2 });
    assert.deepEqual(list.campaigns.map((c: { name: string; status: string }) => [c.name, c.status]), [
      ['Spring Sale', 'scheduled'],
      ['Draft Idea', 'draft'],
      ['Winter Mega Flash Sale', 'active'],
    ]);
    assert.equal((await ok('get', '/admin/campaigns?status=active', 'admin')).campaigns.length, 1);
    assert.equal((await ok('get', '/admin/campaigns?search=spring', 'admin')).campaigns.length, 1);

    const details = (await ok('get', `/admin/campaigns/${live.id}`, 'admin')).campaign;
    assert.deepEqual([details.performance.orders, details.performance.units, details.performance.revenue, details.performance.sellThrough], [2, 3, 6300, 30]);
    assert.deepEqual([details.products[0].soldQuantity, details.products[0].remaining], [3, 7]);
    assert.equal(details.hasOrders, true);
  });

  it('edits respect what has happened: no new start, no removing sold products, no deleting with orders', async () => {
    const c = await create({ products: [line(headphones, 'percentage', 30, { allocatedStock: 10 }), line(speaker, 'percentage', 10)] });
    await startNow(c.id);
    await placed('rahim', [[headphones, 1]]);
    const current = (await ok('get', `/admin/campaigns/${c.id}`, 'admin')).campaign;
    const keep = { startAt: current.startAt, endAt: iso(5 * HOUR) };
    await refused(400, 'VALIDATION_ERROR', 'put', `/admin/campaigns/${c.id}`, 'admin', campaignBody({ ...keep, startAt: iso(3 * HOUR) }));
    await refused(400, 'VALIDATION_ERROR', 'put', `/admin/campaigns/${c.id}`, 'admin', campaignBody({ ...keep, products: [line(speaker, 'percentage', 10)] }));
    await refused(400, 'VALIDATION_ERROR', 'put', `/admin/campaigns/${c.id}`, 'admin', campaignBody({ ...keep, status: 'draft' }));
    // Extending it and changing the discount is fine; the sale goes on with the new discount.
    const saved = (await ok('put', `/admin/campaigns/${c.id}`, 'admin', campaignBody({ ...keep, name: 'Winter Mega Sale', products: [line(headphones, 'percentage', 40, { allocatedStock: 10 })] }))).campaign;
    assert.deepEqual([saved.name, saved.status, saved.productCount, saved.slug], ['Winter Mega Sale', 'active', 1, 'winter-mega-flash-sale']);
    assert.equal((await productPage(headphones)).price, 1800);
    assert.equal((await lineOf(c.id, headphones)).soldQuantity, 1);

    await refused(409, 'CAMPAIGN_LOCKED', 'delete', `/admin/campaigns/${c.id}`, 'admin');
    await ok('patch', `/admin/campaigns/${c.id}/cancel`, 'admin');
    await refused(409, 'CAMPAIGN_HAS_ORDERS', 'delete', `/admin/campaigns/${c.id}`, 'admin');

    const draft = await create({ name: 'Throwaway', status: 'draft', products: [line(watch, 'percentage', 5)] });
    await ok('delete', `/admin/campaigns/${draft.id}`, 'admin');
    await refused(404, 'CAMPAIGN_NOT_FOUND', 'get', `/admin/campaigns/${draft.id}`, 'admin');
    assert.equal(await CampaignProduct.countDocuments({ campaign: draft.id }), 0);
  });

  it('the product picker shows live products and which are busy in another campaign', async () => {
    await create();
    const res = await ok('get', `/admin/campaigns/product-options?startAt=${encodeURIComponent(iso(2 * HOUR))}&endAt=${encodeURIComponent(iso(3 * HOUR))}`, 'admin');
    const byTitle = Object.fromEntries(res.products.map((p: { title: string; busyIn: string | null }) => [p.title, p.busyIn]));
    assert.deepEqual(byTitle, { 'Bluetooth Speaker': null, 'Smart Watch': null, 'Wireless Headphones': 'Winter Mega Flash Sale' });
    assert.deepEqual(res.categories, ['audio']);
    assert.equal((await ok('get', '/admin/campaigns/product-options?search=watch', 'admin')).products.length, 1);
  });
});

describe('customer campaign pages', () => {
  it('list products with filters and sorting, and hide everything internal', async () => {
    const c = await create({ products: [line(headphones, 'percentage', 30, { allocatedStock: 30 }), line(speaker, 'percentage', 10), line(watch, 'fixed_price', 1000)] });
    await startNow(c.id);
    const page = await ok('get', `/campaigns/${c.slug}`);
    assert.deepEqual([page.campaign.status, page.campaign.maxDiscount, page.campaign.history, page.campaign.createdBy], ['active', 50, undefined, undefined]);
    const byDiscount = await ok('get', `/campaigns/${c.slug}/products`);
    assert.deepEqual(byDiscount.products.map((p: { product: { title: string } }) => p.product.title), ['Smart Watch', 'Wireless Headphones', 'Bluetooth Speaker']);
    const cheap = await ok('get', `/campaigns/${c.slug}/products?sort=price_asc&limit=2`);
    assert.deepEqual([cheap.products.map((p: { campaignPrice: number }) => p.campaignPrice), cheap.pages], [[1000, 2100], 2]);
    assert.equal((await ok('get', `/campaigns/${c.slug}/products?search=speaker`)).total, 1);
    assert.equal((await ok('get', `/campaigns/${c.slug}/products?category=phones`)).total, 0);
    assert.equal(byDiscount.products[1].product.price, 2100);
    assert.equal(byDiscount.products[1].product.costPrice, undefined);
    await refused(404, 'CAMPAIGN_NOT_FOUND', 'get', '/campaigns/no-such-sale');
    await refused(404, 'CAMPAIGN_NOT_FOUND', 'get', '/campaigns/%24where');
  });

  it('the outside cron endpoint exists only with a secret, and checks it', async () => {
    await refused(404, 'NOT_FOUND', 'post', '/campaigns/schedule/run');
    process.env.CAMPAIGN_CRON_SECRET = 'x'.repeat(32);
    try {
      await refused(401, 'TOKEN_INVALID', 'post', '/campaigns/schedule/run');
      const res = await request(app).post('/api/v1/campaigns/schedule/run').set('Authorization', `Bearer ${'x'.repeat(32)}`);
      assert.deepEqual([res.status, res.body.started, res.body.completed], [200, 0, 0]);
    } finally {
      delete process.env.CAMPAIGN_CRON_SECRET;
    }
  });
});
