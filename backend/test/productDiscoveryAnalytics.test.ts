// Product Discovery Analytics (docs/PRODUCT_DISCOVERY_ANALYTICS.md): failed searches, product views and wishlists,
// recorded through the real tracking endpoints (search results, product events, wishlist) and read back through the
// seller and admin analytics endpoints. Events are moved to known times where a period matters; a seller only ever
// sees their own shop and the searches related to it.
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

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: '100000',
  SELLER_ORDER_RATE_LIMIT: '100000',
  ORDER_PLACE_RATE_LIMIT: '100000',
  SELLER_ANALYTICS_RATE_LIMIT: '100000',
  ANALYTICS_EXPORT_RATE_LIMIT: '100000',
  SEARCH_RESULT_RATE_LIMIT: '100000',
  PRODUCT_EVENT_RATE_LIMIT: '100000',
  WISHLIST_WRITE_RATE_LIMIT: '100000',
  RATE_LIMIT_MAX_REQUESTS: '100000',
});
for (const name of ['EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'CLIENT_URL', 'JWT_SECRET', 'PRODUCT_VIEW_SESSION_MINUTES', 'MIN_CONVERSION_SAMPLE', 'VIEW_ATTRIBUTION_DAYS']) {
  delete process.env[name];
}

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Category } = await import('../src/models/Category.js');
const { default: Order } = await import('../src/models/Order.ts');
const { default: Wishlist } = await import('../src/models/Wishlist.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { default: SearchEvent } = await import('../src/models/SearchEvent.ts');
const { default: SearchClaim } = await import('../src/models/SearchClaim.ts');
const { default: ProductView } = await import('../src/models/ProductView.ts');
const { default: WishlistEvent } = await import('../src/models/WishlistEvent.ts');
const { default: ProductInteraction } = await import('../src/models/ProductInteraction.ts');
const { ProductEngagement, ProductEventSeen } = await import('../src/models/ProductEngagement.ts');
const { recordWishlistActivity } = await import('../src/services/wishlistActivity.ts');
const { looksPersonal } = await import('../src/services/searchTracking.ts');
const { DAY_MS } = await import('../src/utils/days.ts');

type Who = 'rahim' | 'karim' | 'salma' | 'nadia' | 'tanvir' | 'gadget' | 'books' | 'newshop' | 'admin';
type Name = 'phone' | 'watch' | 'novel' | 'draft';
const ids = {} as Record<Who, string>;
const tokens = {} as Record<Who, string>;
const addresses = {} as Record<Who, string>;
const products = {} as Record<Name, string>;
const categories = {} as Record<'electronics' | 'phones' | 'wearables' | 'books', string>;
const PASSWORD = 'Secret123';
const CUSTOMERS = ['rahim', 'karim', 'salma', 'nadia', 'tanvir'] as const;
const PEOPLE: Record<Who, { role: string; shop?: string }> = {
  rahim: { role: 'customer' },
  karim: { role: 'customer' },
  salma: { role: 'customer' },
  nadia: { role: 'customer' },
  tanvir: { role: 'customer' },
  gadget: { role: 'seller', shop: 'Gadget House' },
  books: { role: 'seller', shop: 'Book Corner' },
  newshop: { role: 'seller', shop: 'New Shop' },
  admin: { role: 'admin' },
};
const MODELS = [User, Product, Category, Order, Wishlist, EmailJob, SearchEvent, SearchClaim, ProductView, WishlistEvent, ProductInteraction, ProductEngagement, ProductEventSeen] as unknown as mongoose.Model<unknown>[];

const BROWSER = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

type Method = 'get' | 'post' | 'patch' | 'put' | 'delete';
const call = (method: Method, url: string, who?: Who, body?: object) => {
  const req = request(app)[method](`/api/v1${url}`).set('User-Agent', BROWSER);
  if (who) req.set('Authorization', `Bearer ${tokens[who]}`);
  return body ? req.send(body) : req;
};
const ok = async (method: Method, url: string, who: Who, body?: object) => {
  const res = await call(method, url, who, body);
  assert.ok(res.status < 300, `${method} ${url}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
const wait = () => new Promise((r) => setTimeout(r, 10));
const settled = async () => {
  for (let i = 0; i < 300 && (await Order.exists({ 'pendingEmails.0': { $exists: true } })); i++) await wait();
};

// ---------- Visitors: an account, or a guest with their own cookie ----------

type Visitor = { who?: Who; agent?: ReturnType<typeof request.agent>; consent?: boolean; ua?: string };
const guest = (): Visitor => ({ agent: request.agent(app) });
const track = (v: Visitor, url: string, body: object) => {
  const base = v.agent ?? request(app);
  const req = base.post(`/api/v1${url}`).set('User-Agent', v.ua ?? BROWSER).set('X-Requested-With', 'XMLHttpRequest');
  if (v.consent !== false) req.set('X-Analytics-Consent', 'granted');
  if (v.who) req.set('Authorization', `Bearer ${tokens[v.who]}`);
  return req.send(body);
};
const search = async (v: Visitor, keyword: string, filters?: object) => {
  const res = await track(v, '/search/results', { keyword, ...(filters && { filters }) });
  assert.equal(res.status, 202, JSON.stringify(res.body));
};
const view = async (v: Visitor, name: Name, source?: string) => {
  const res = await track(v, '/homepage/events', { productId: products[name], type: 'view', ...(source && { source }) });
  assert.equal(res.status, 202, JSON.stringify(res.body));
};
const customer = (who: Who): Visitor => ({ who });

// ---------- A known week, in Bangladesh time ----------

const DHAKA = 6 * 3_600_000;
const dayStr = (t: number) => new Date(t + DHAKA).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => dayStr(Date.parse(`${day}T00:00:00Z`) - DHAKA + n * DAY_MS);
const SAT = (() => {
  let d = dayStr(Date.now() - 42 * DAY_MS);
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 6) d = addDays(d, -1);
  return d;
})();
const WEEK = `range=custom&from=${SAT}&to=${addDays(SAT, 6)}`;
const at = (day: number, h = 12) => new Date(Date.parse(`${addDays(SAT, day)}T00:00:00Z`) - DHAKA + h * 3_600_000);

let mongod: MongoMemoryServer;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all(MODELS.map((m) => m.init()));
});
after(async () => {
  await settled();
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await settled();
  await Promise.all(MODELS.map((m) => m.deleteMany({})));
  for (const [who, { role, shop }] of Object.entries(PEOPLE) as [Who, (typeof PEOPLE)[Who]][]) {
    const user = await User.create({
      name: `${who[0].toUpperCase()}${who.slice(1)} Test`,
      email: `${who}@example.com`,
      password: PASSWORD,
      role,
      phone: '+8801712345678',
      isEmailVerified: true,
      addresses: [{ fullName: 'Test Person', phone: '+8801712345678', street: 'House 12, Road 5', city: 'Dhaka', state: 'Dhaka', postalCode: '1212', country: 'Bangladesh', isDefault: true }],
      ...(shop && { seller: { shopName: shop, slug: shop.toLowerCase().replace(' ', '-'), status: 'approved', businessType: 'individual', appliedAt: new Date() } }),
    });
    ids[who] = String(user._id);
    addresses[who] = String((user.addresses as unknown as { _id: unknown }[])[0]._id);
    const res = await request(app).post('/api/v1/auth/login').send({ email: `${who}@example.com`, password: PASSWORD });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[who] = res.body.data.accessToken;
  }
  const electronics = await Category.create({ name: 'Electronics', slug: 'electronics' });
  const phones = await Category.create({ name: 'Phones', slug: 'phones', parentId: electronics._id });
  const wearables = await Category.create({ name: 'Wearables', slug: 'wearables', parentId: electronics._id });
  const books = await Category.create({ name: 'Books', slug: 'books' });
  Object.assign(categories, { electronics: String(electronics._id), phones: String(phones._id), wearables: String(wearables._id), books: String(books._id) });
  const make = async (name: Name, title: string, brand: string, price: number, category: string, seller: Who, extra: object = {}) => {
    const p = await Product.create({ title, brand, category, price, stock: 500, image: `https://example.com/${name}.jpg`, seller: ids[seller], ...extra });
    products[name] = String(p._id);
  };
  await make('phone', 'Galaxy Phone', 'Samsung', 1000, 'phones', 'gadget');
  await make('watch', 'Smart Watch', 'Amazfit', 300, 'wearables', 'gadget');
  await make('novel', 'Bengali Novel', 'Anupam', 500, 'books', 'books');
  await make('draft', 'Secret Prototype', 'Samsung', 900, 'phones', 'gadget', { status: 'draft' });
});

// ---------- Orders through the real endpoints ----------

const STEPS = ['confirmed', 'processing', 'packed', 'shipped', 'out_for_delivery', 'delivered'];
const paid = async (who: Who, cart: Partial<Record<Name, number>>) => {
  const items = Object.entries(cart).map(([name, quantity]) => ({ productId: products[name as Name], quantity }));
  const { order } = await ok('post', '/orders', who, { items, addressId: addresses[who], paymentMethod: 'cod' });
  await settled();
  for (const status of STEPS) await ok('patch', `/seller/orders/${order.id}/status`, 'gadget', { status });
  await ok('patch', `/orders/${order.id}/payment`, 'admin', { status: 'paid' });
  await settled();
  return order.id as string;
};

const get = async (path: string, who: Who = 'gadget') => (await ok('get', `/seller/analytics/${path}`, who)).analytics;
const queries = (rows: { query: string }[]) => rows.map((r) => r.query);
/** Moves every event of a collection to a time. */
const moveAll = (model: mongoose.Model<unknown>, date: Date, filter: object = {}) => model.collection.updateMany(filter, { $set: { at: date } });

// ---------- Failed searches ----------

describe('failed searches', () => {
  it('classify searches by what the API finds, filters included, and count each searcher once a day (1–4)', async () => {
    await search(customer('rahim'), 'Galaxy'); // 1. finds the Galaxy Phone
    await search(customer('rahim'), 'samsung s99 ultra'); // 2. finds nothing
    await search(customer('rahim'), 'galaxy', { minPrice: 5000 }); // 3. finds it, but not at that price
    await search(customer('rahim'), 'galaxy', { category: ['books'] }); // 3. not in that category
    await search(customer('rahim'), 'Samsung  S99 ULTRA'); // 4. the same search again, other spelling: counted once
    await search(customer('karim'), 'samsung s99 ultra'); // 4. another searcher
    await search(guest(), 'samsung s99 ultra'); // 4. and a guest

    const events = await SearchEvent.find().sort({ at: 1 }).lean();
    assert.deepEqual(
      events.map((e) => [e.normalizedQuery, e.status, e.resultCount]),
      [
        ['galaxy', 'successful', 1],
        ['samsung s99 ultra', 'failed', 0],
        ['galaxy', 'failed', 0],
        ['galaxy', 'failed', 0],
        ['samsung s99 ultra', 'failed', 0],
        ['samsung s99 ultra', 'failed', 0],
      ],
    );
    assert.ok(events.every((e) => !('userId' in e) && !('user' in e) && typeof e.searcher === 'string'), 'no account id is stored');
    assert.deepEqual(events[2].filters, { minPrice: 5000 });

    const a = await get('failed-searches?range=7d');
    assert.equal(a.scope, 'shop');
    // Every one is the shop's: “galaxy” names its phone (even when the filters left it out), “samsung” is its brand.
    assert.deepEqual([a.totals.searches, a.totals.failed, a.totals.failedRate, a.totals.uniqueFailedQueries], [6, 5, 83.3, 2]);
    assert.deepEqual(queries(a.rows), ['samsung s99 ultra', 'galaxy']);
    const top = a.rows[0];
    assert.deepEqual([top.frequency, top.uniqueSearchers, top.category, top.growth], [3, 3, null, null]);
    assert.deepEqual([a.rows[1].frequency, a.rows[1].uniqueSearchers, a.rows[1].category], [2, 1, 'Electronics › Phones'], 'the most specific of the categories it was about');
    assert.equal((await get('failed-searches?range=7d', 'books')).totals.searches, 1, 'the bookshop: only “galaxy” filtered by Books');
    assert.deepEqual(a.mostFrequent, { query: 'samsung s99 ultra', frequency: 3 });
    assert.deepEqual(top.suggestions.map((s: { title: string }) => s.title), ['Galaxy Phone'], 'a product of the shop sharing a word (its brand)');
    assert.equal(a.trend.reduce((n: number, p: { failed: number }) => n + p.failed, 0), 5);
    assert.ok(a.insights.some((i: { kind: string }) => i.kind === 'most-frequent'));
    assert.ok(a.insights.some((i: { kind: string }) => i.kind === 'high-failed-rate'));
    assert.ok(a.limitedByRetention === false && a.retentionDays === 180);
  });

  it('show a shop only searches related to it, and admins all of them (15)', async () => {
    await search(customer('rahim'), 'iphone 99', { category: ['phones'] }); // filtered by the shop's category
    await search(customer('rahim'), 'zzqx blorp'); // related to nobody
    await search(customer('karim'), 'anupam poetry'); // the bookshop's brand
    await search(customer('karim'), 'cookbook'); // no category, no brand: nobody's

    assert.deepEqual(queries((await get('failed-searches?range=7d')).rows), ['iphone 99']);
    assert.deepEqual(queries((await get('failed-searches?range=7d', 'books')).rows), ['anupam poetry']);
    const empty = await get('failed-searches?range=7d', 'newshop');
    assert.deepEqual([empty.totals.searches, empty.rows.length], [0, 0], 'a shop without products sees no searches');

    const platform = (await ok('get', '/admin/analytics/failed-searches?range=7d&sort=recent', 'admin')).analytics;
    assert.equal(platform.scope, 'platform');
    assert.deepEqual(queries(platform.rows).sort(), ['anupam poetry', 'cookbook', 'iphone 99', 'zzqx blorp']);
    assert.equal((await call('get', '/admin/analytics/failed-searches', 'gadget')).status, 403, 'sellers can’t read platform-wide searches');
    assert.equal((await call('get', '/seller/analytics/failed-searches?sellerId=' + ids.books, 'gadget')).status, 400, 'no seller id to send');

    // Filters: category, part of the query, device.
    assert.deepEqual(queries((await get(`failed-searches?range=7d&category=${categories.books}`)).rows), []);
    assert.deepEqual(queries((await ok('get', '/admin/analytics/failed-searches?range=7d&q=blo', 'admin')).analytics.rows), ['zzqx blorp']);
    assert.equal((await ok('get', '/admin/analytics/failed-searches?range=7d&device=mobile', 'admin')).analytics.totals.searches, 0);
  });

  it('never store personal-looking searches or count bots and people without consent (16)', async () => {
    await search(customer('rahim'), 'call me 01712 345678');
    await search(customer('rahim'), 'rahim@example.com');
    await search({ who: 'rahim', consent: false }, 'no consent here');
    await search({ ua: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' }, 'crawler words');
    await search(customer('gadget'), 'seller looking'); // sellers and admins aren't shoppers
    assert.equal(await SearchEvent.countDocuments(), 0);
    assert.ok(looksPersonal('+880 1712-345678') && looksPersonal('www.example.com') && !looksPersonal('iphone 15 pro max 256gb'));

    // Eleven guests on one network: ten counted.
    for (let i = 0; i < 11; i++) await search(guest(), 'zzqx blorp');
    assert.equal(await SearchEvent.countDocuments(), 10);

    const bad = await track(customer('rahim'), '/search/results', { keyword: 'phone', filters: { minPrice: { $gt: 0 } } });
    assert.equal(bad.status, 400, 'filters are plain values');
    assert.equal((await track(customer('rahim'), '/search/results', { keyword: 'x' })).status, 400);
  });

  it('compare periods, sort by growth and recency, and export without searchers (14)', async () => {
    for (const who of ['rahim', 'karim', 'salma'] as const) await search(customer(who), 'samsung fold');
    await search(customer('rahim'), 'samsung tab');
    await moveAll(SearchEvent, at(2));
    await search(customer('nadia'), 'samsung tab');
    await SearchEvent.collection.updateMany({ at: { $gt: at(3) } }, { $set: { at: at(-3) } }); // the week before
    // Two more of "samsung tab" in the week itself: rahim's (day 2) and two new ones on day 5.
    await SearchClaim.deleteMany({});
    await search(customer('salma'), 'samsung tab');
    await search(customer('tanvir'), 'samsung tab');
    await SearchEvent.collection.updateMany({ at: { $gt: at(3) } }, { $set: { at: at(5) } });

    const a = await get(`failed-searches?${WEEK}`);
    assert.deepEqual(
      a.rows.map((r: { query: string; frequency: number; previousFrequency: number; growth: number | null }) => [r.query, r.frequency, r.previousFrequency, r.growth]),
      [
        ['samsung tab', 3, 1, 200], // as many as “samsung fold”: the more recent first
        ['samsung fold', 3, 0, null],
      ],
    );
    assert.equal(a.trend.length, 7);
    assert.deepEqual(a.trend.map((p: { failed: number }) => p.failed), [0, 0, 4, 0, 0, 2, 0]);
    assert.deepEqual([a.totals.previousFailed, a.totals.failedChange], [1, 500]);
    assert.deepEqual(queries((await get(`failed-searches?${WEEK}&sort=recent`)).rows), ['samsung tab', 'samsung fold']);
    assert.deepEqual(queries((await get(`failed-searches?${WEEK}&sort=growth`)).rows), ['samsung fold', 'samsung tab'], 'new searches first');
    assert.deepEqual(queries((await get(`failed-searches?${WEEK}&limit=1&page=2`)).rows), ['samsung fold']);

    const csv = await call('get', `/seller/analytics/product-discovery-export?section=failed-searches&${WEEK}`, 'gadget');
    assert.equal(csv.status, 200);
    assert.match(csv.headers['content-type'], /text\/csv/);
    assert.match(csv.text, /Search,Failed searches,Different searchers/);
    assert.match(csv.text, /samsung fold,3,3,0,,/);
    const searchers = (await SearchEvent.find().lean()).map((e) => e.searcher);
    assert.ok(!searchers.some((s) => csv.text.includes(s)) && !csv.text.includes('@'), 'no searcher in the file');
  });
});

// ---------- Product views ----------

describe('product views', () => {
  it('count one view per visitor per session, apart from unique visitors, with consent only (5–7)', async () => {
    for (let i = 0; i < 5; i++) await view(customer('rahim'), 'phone', 'search'); // 5. reloading: one view
    await view(customer('karim'), 'phone', 'category'); // 6. another customer
    const g = guest();
    await view(g, 'phone'); // 7. a guest: counted, as direct
    await view(g, 'phone');
    await view({ consent: false }, 'phone'); // no consent: not counted
    await view({ ua: PHONE, agent: request.agent(app) }, 'watch', 'home');

    const a = await get('product-views?range=7d');
    assert.deepEqual([a.totals.views, a.totals.uniqueViews, a.totals.productsViewed], [4, 4, 2]);
    const phone = a.rows[0];
    assert.deepEqual([phone.title, phone.views, phone.uniqueViews, phone.category, phone.listed, phone.stock], ['Galaxy Phone', 3, 3, 'Electronics › Phones', true, 500]);
    assert.deepEqual(a.bySource.map((s: { source: string; views: number }) => [s.source, s.views]).sort(), [
      ['category', 1],
      ['direct', 1],
      ['home', 1],
      ['search', 1],
    ]);
    assert.deepEqual(a.byDevice.map((d: { device: string; views: number }) => [d.device, d.views]), [
      ['desktop', 3],
      ['mobile', 1],
    ]);
    assert.deepEqual(a.settings, { sessionMinutes: 30, attributionDays: 7, minConversionSample: 10 });
    const stored = await ProductView.find().lean();
    assert.ok(stored.every((v) => typeof v.viewer === 'string' && !('user' in v)), 'a keyed hash, never the account');
    assert.equal((await ProductEngagement.findOne({ product: products.phone }).lean())?.views, 3, 'Trending counts the same views');

    // Filters
    assert.equal((await get('product-views?range=7d&device=mobile')).totals.views, 1);
    assert.equal((await get('product-views?range=7d&source=search')).totals.views, 1);
    assert.deepEqual((await get(`product-views?range=7d&product=${products.watch}`)).rows.map((r: { title: string }) => r.title), ['Smart Watch']);
    assert.equal((await get(`product-views?range=7d&category=${categories.phones}`)).total, 1);
  });

  it('a later visit counts as a new view, but never more than one per session window', async () => {
    await view(customer('rahim'), 'phone');
    await ProductEventSeen.deleteMany({}); // half an hour later
    await view(customer('rahim'), 'phone');
    let a = await get('product-views?range=7d');
    assert.deepEqual([a.totals.views, a.totals.uniqueViews], [2, 1], 'two visits, one visitor');

    process.env.PRODUCT_VIEW_SESSION_MINUTES = '120';
    try {
      await ProductEventSeen.deleteMany({});
      await view(customer('rahim'), 'phone'); // within two hours of the last one
      a = await get('product-views?range=7d');
      assert.equal(a.totals.views, 2);
      assert.equal(a.settings.sessionMinutes, 120);
    } finally {
      delete process.env.PRODUCT_VIEW_SESSION_MINUTES;
    }
  });

  it('ignore bots, sellers, admins, unpublished products and floods from one network (16, 18)', async () => {
    await view({ ua: 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)' }, 'phone');
    await view({ ua: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0 Safari/537.36' }, 'phone');
    await view({ ua: 'curl/8.4.0' }, 'phone');
    await view(customer('gadget'), 'phone');
    await view(customer('admin'), 'phone');
    await view(customer('rahim'), 'draft'); // 18. not published
    assert.equal(await ProductView.countDocuments(), 0);
    for (let i = 0; i < 12; i++) await view(guest(), 'watch');
    assert.equal(await ProductView.countDocuments(), 10, 'ten guests of one network per product per half hour');
    const res = await track(customer('rahim'), '/homepage/events', { productId: products.phone, type: 'view', source: 'evil' });
    assert.equal(res.status, 400);
  });

  it('keep views with the shop they happened in when a product is unpublished or changes hands (18)', async () => {
    await view(customer('rahim'), 'phone');
    await view(customer('karim'), 'watch');
    await Product.updateOne({ _id: products.phone }, { $set: { status: 'archived' } });
    let a = await get('product-views?range=7d');
    const phone = a.rows.find((r: { title: string }) => r.title === 'Galaxy Phone');
    assert.deepEqual([phone.views, phone.listed], [1, false], 'its past views stay, marked as no longer listed');

    await Product.updateOne({ _id: products.watch }, { $set: { seller: ids.newshop } });
    a = await get('product-views?range=7d');
    const watch = a.rows.find((r: { productId: string }) => r.productId === products.watch);
    assert.deepEqual([watch.views, watch.slug, watch.stock], [1, null, null], 'the old shop keeps its history, without the product’s current details');
    assert.equal((await get('product-views?range=7d', 'newshop')).totals.views, 0, 'the new owner doesn’t get the old owner’s views');
    await view(customer('salma'), 'watch');
    assert.equal((await get('product-views?range=7d', 'newshop')).totals.views, 1);
  });

  it('estimate conversion from signed-in viewers who bought, and flag high views without sales (12)', async () => {
    await view(customer('rahim'), 'phone');
    await view(customer('karim'), 'phone');
    await paid('rahim', { phone: 1 });
    // The watch: ten viewers (guests), nothing sold.
    for (let i = 0; i < 10; i++) await view(guest(), 'watch');

    const a = await get('product-views?range=7d');
    const phone = a.rows.find((r: { title: string }) => r.title === 'Galaxy Phone');
    assert.deepEqual(phone.conversion, { rate: 50, buyers: 1, viewers: 2, reliable: false });
    assert.equal(phone.unitsSold, 1);
    const watch = a.rows.find((r: { title: string }) => r.title === 'Smart Watch');
    assert.deepEqual(watch.conversion, { rate: null, buyers: 0, viewers: 0, reliable: false }, 'guests can’t be followed to a purchase: unavailable');
    assert.deepEqual(a.totals.conversion, { rate: 50, buyers: 1, viewers: 2, reliable: false });
    const noSales = a.insights.find((i: { kind: string }) => i.kind === 'views-no-sales');
    assert.equal(noSales?.productId, products.watch);
    assert.equal(a.insights[0].kind, 'most-viewed');
    assert.deepEqual(
      (await get('product-views?range=7d&sort=conversion')).rows.map((r: { title: string }) => r.title),
      ['Galaxy Phone', 'Smart Watch'],
      'no rate sorts last',
    );

    // Bought before viewing: not a conversion.
    await ProductInteraction.collection.updateMany({}, { $set: { at: new Date(Date.now() + 60_000) } });
    assert.equal((await get('product-views?range=7d')).totals.conversion.buyers, 0);
  });

  it('compare views with the period before and draw the trend (14)', async () => {
    await view(customer('rahim'), 'phone');
    await moveAll(ProductView, at(-4));
    await ProductEventSeen.deleteMany({});
    for (const who of ['rahim', 'karim', 'salma'] as const) await view(customer(who), 'phone');
    await ProductView.collection.updateMany({ at: { $gt: at(0) } }, { $set: { at: at(3) } });
    const a = await get(`product-views?${WEEK}`);
    assert.deepEqual([a.totals.views, a.totals.previousViews, a.totals.viewsChange], [3, 1, 200]);
    assert.deepEqual(a.trend.map((p: { views: number }) => p.views), [0, 0, 0, 3, 0, 0, 0]);
    assert.equal(a.rows[0].growth, 200);
    assert.deepEqual(a.byCategory, [{ category: 'Electronics › Phones', views: 3, uniqueViews: 3 }]);

    const csv = await call('get', `/seller/analytics/product-discovery-export?section=product-views&${WEEK}`, 'gadget');
    assert.equal(csv.status, 200);
    assert.match(csv.text, /Product,Category,Views,Unique views/);
    assert.match(csv.text, /Galaxy Phone,Electronics › Phones,3,3,1,200/);
  });
});

// ---------- Wishlists ----------

describe('wishlists', () => {
  const add = (who: Who, name: Name) => ok('post', '/wishlist/add', who, { productId: products[name] });
  const remove = (who: Who, name: Name) => ok('delete', `/wishlist/remove/${products[name]}`, who);

  it('keep additions, removals, active entries and different customers apart (8–10)', async () => {
    await add('rahim', 'phone'); // 8
    await add('rahim', 'phone'); // already saved: nothing happened
    await remove('rahim', 'phone'); // 9
    await add('rahim', 'phone'); // 10. again within half an hour: the same addition
    await add('karim', 'phone');
    await add('karim', 'watch');
    await remove('karim', 'watch');
    await remove('karim', 'watch'); // wasn't there any more: nothing happened

    let a = await get('wishlists?range=7d');
    assert.deepEqual(
      [a.totals.additions, a.totals.removals, a.totals.uniqueCustomers, a.totals.activeEntries, a.totals.productsWishlisted],
      [3, 2, 2, 2, 1],
    );
    const phone = a.rows.find((r: { title: string }) => r.title === 'Galaxy Phone');
    assert.deepEqual([phone.activeEntries, phone.additions, phone.removals, phone.uniqueCustomers], [2, 2, 1, 2]);
    const watch = a.rows.find((r: { title: string }) => r.title === 'Smart Watch');
    assert.deepEqual([watch.activeEntries, watch.additions, watch.removals], [0, 1, 1]);
    assert.deepEqual(a.mostWishlisted, { productId: products.phone, title: 'Galaxy Phone', activeEntries: 2 });
    assert.ok(a.trackingSince);

    // Added again later (past the half hour): a second addition, still one active entry and one customer.
    const later = new Date(Date.now() + 31 * 60_000);
    await recordWishlistActivity({ id: ids.rahim, role: 'customer' }, 'remove', [products.phone], later);
    await recordWishlistActivity({ id: ids.rahim, role: 'customer' }, 'add', [products.phone], new Date(later.getTime() + 1000));
    await WishlistEvent.collection.updateMany({ at: { $gt: new Date() } }, { $set: { at: new Date() } });
    a = await get('wishlists?range=7d');
    const again = a.rows.find((r: { title: string }) => r.title === 'Galaxy Phone');
    assert.deepEqual([again.activeEntries, again.additions, again.uniqueCustomers], [2, 3, 2]);

    const stored = await WishlistEvent.find().lean();
    assert.ok(stored.every((e) => typeof e.customer === 'string' && e.customer !== ids.rahim && e.customer !== ids.karim), 'a keyed hash, never the account');
    await add('gadget', 'novel'); // a seller's own wishlist isn't customers' interest
    assert.equal(await WishlistEvent.countDocuments({ product: products.novel }), 0);
  });

  it('count clearing and merging, and flag wished-for products that are out of or low on stock (11, 13)', async () => {
    for (const who of CUSTOMERS) await add(who, 'phone');
    for (const who of ['rahim', 'karim', 'salma'] as const) await add(who, 'watch');
    await ok('post', '/wishlist/merge', 'nadia', { productIds: [products.watch, products.novel] });
    await ok('delete', '/wishlist/clear', 'tanvir');
    await Product.updateOne({ _id: products.phone }, { $set: { stock: 0 } }); // 11
    await Product.updateOne({ _id: products.watch }, { $set: { stock: 3 } });

    const a = await get('wishlists?range=7d');
    assert.deepEqual([a.totals.additions, a.totals.removals, a.totals.activeEntries], [9, 1, 8]);
    const kinds = a.insights.map((i: { kind: string; productId?: string }) => `${i.kind}:${i.productId === products.phone ? 'phone' : 'watch'}`);
    assert.ok(kinds.includes('most-added:phone'), JSON.stringify(kinds)); // 13
    assert.ok(kinds.includes('wished-out-of-stock:phone'), JSON.stringify(kinds));
    assert.ok(kinds.includes('wished-low-stock:watch'), JSON.stringify(kinds));
    assert.deepEqual(
      (await get('wishlists?range=7d&sort=stock')).rows.map((r: { title: string; stock: number }) => [r.title, r.stock]),
      [
        ['Galaxy Phone', 0],
        ['Smart Watch', 3],
      ],
    );
    assert.equal((await get('wishlists?range=7d', 'books')).totals.additions, 1, 'the novel merged into a wishlist is the bookshop’s');
    assert.equal((await get('product-views?range=7d')).rows.length, 0);
    const overview = await get('product-discovery-overview?range=7d');
    assert.deepEqual([overview.wishlists.activeEntries, overview.wishlists.additions], [8, 9]);
  });

  it('separate what is in wishlists now from additions in the period, and export without customers (14)', async () => {
    await add('rahim', 'phone');
    await add('karim', 'phone');
    await WishlistEvent.collection.updateMany({}, { $set: { at: at(-2) } }); // added the week before
    await add('salma', 'phone');
    await WishlistEvent.collection.updateMany({ at: { $gt: at(0) } }, { $set: { at: at(1) } });

    const a = await get(`wishlists?${WEEK}`);
    assert.deepEqual([a.totals.additions, a.totals.previousAdditions, a.totals.activeEntries, a.totals.additionsChange], [1, 2, 3, -50]);
    assert.deepEqual(a.trend.map((p: { additions: number }) => p.additions), [0, 1, 0, 0, 0, 0, 0]);
    assert.deepEqual(a.byCategory, [{ category: 'Electronics › Phones', additions: 1, removals: 0, activeEntries: 3 }]);

    const csv = await call('get', `/seller/analytics/product-discovery-export?section=wishlists&${WEEK}`, 'gadget');
    assert.equal(csv.status, 200);
    assert.match(csv.text, /Galaxy Phone,Electronics › Phones,3,1,0,1,2,-50,0,1000,500/);
    assert.ok(!csv.text.includes('@') && !csv.text.includes(ids.rahim));
  });
});

// ---------- Overview, access and empty shops ----------

describe('overview and access', () => {
  it('sum up the four headline figures from real events', async () => {
    await search(customer('rahim'), 'galaxy');
    await search(customer('rahim'), 'samsung s99');
    await view(customer('rahim'), 'phone');
    await view(customer('karim'), 'phone');
    await ok('post', '/wishlist/add', 'rahim', { productId: products.phone });
    const o = await get('product-discovery-overview?range=30d');
    assert.deepEqual(o.searches, { total: 2, failed: 1, failedRate: 50, previousFailedRate: null, change: null, uniqueFailedQueries: 1, uniqueFailedQueriesChange: null });
    assert.deepEqual([o.views.total, o.views.unique], [2, 2]);
    assert.deepEqual([o.wishlists.activeEntries, o.wishlists.additions], [1, 1]);
    assert.ok(o.insights.length > 0 && o.insights.length <= 6);
  });

  it('show an empty shop zeros and no made-up insights (17)', async () => {
    for (const path of ['failed-searches', 'product-views', 'wishlists']) {
      const a = await get(`${path}?range=90d`, 'newshop');
      assert.deepEqual([a.rows, a.total, a.insights], [[], 0, []], path);
    }
    const o = await get('product-discovery-overview?range=90d', 'newshop');
    assert.deepEqual([o.searches.total, o.searches.failedRate, o.views.total, o.wishlists.activeEntries, o.insights], [0, null, 0, 0, []]);
  });

  it('keep each shop to itself and refuse bad requests (15)', async () => {
    await view(customer('rahim'), 'novel');
    await ok('post', '/wishlist/add', 'rahim', { productId: products.novel });
    assert.equal((await get('product-views?range=7d')).totals.views, 0, 'another shop’s views');
    assert.equal((await get('wishlists?range=7d')).totals.activeEntries, 0, 'another shop’s wishlists');
    assert.equal((await get(`product-views?range=7d&product=${products.novel}`)).total, 0, 'another shop’s product as a filter: nothing');
    assert.equal((await get('product-views?range=7d', 'books')).totals.views, 1);

    assert.equal((await call('get', '/seller/analytics/product-views')).status, 401);
    assert.equal((await call('get', '/seller/analytics/wishlists', 'rahim')).status, 403);
    assert.equal((await call('get', `/seller/analytics/product-views?sellerId=${ids.books}`, 'gadget')).status, 400);
    assert.equal((await call('get', '/seller/analytics/wishlists?sort=cheapest', 'gadget')).status, 400);
    assert.equal((await call('get', '/seller/analytics/product-views?device=fridge', 'gadget')).status, 400);
    assert.equal((await call('get', '/seller/analytics/product-discovery-export?section=customers', 'gadget')).status, 400);
    assert.equal((await call('get', '/seller/analytics/failed-searches?range=custom&from=2026-01-02&to=2026-01-01', 'gadget')).status, 400);
  });
});

// ---------- Admins: platform-wide product analytics ----------

describe('platform product analytics (admins)', () => {
  const admin = async (path: string) => (await ok('get', `/admin/analytics/${path}`, 'admin')).analytics;

  it('count every shop’s views, unique views apart, refreshes once, ranked both ways and paged', async () => {
    await view(customer('rahim'), 'phone');
    await view(customer('rahim'), 'phone'); // a refresh within the session window: not counted again
    await view(customer('karim'), 'phone');
    await view(customer('salma'), 'phone');
    await view(customer('rahim'), 'novel');
    await view(customer('karim'), 'novel');
    await view(customer('rahim'), 'watch');
    await view(customer('rahim'), 'draft'); // not listed: never counted

    const a = await admin('most-viewed?range=7d');
    assert.equal(a.scope, 'platform');
    assert.deepEqual([a.totals.views, a.totals.uniqueViews, a.total], [6, 3, 3]);
    assert.deepEqual(
      a.rows.map((r: { title: string; views: number }) => [r.title, r.views]),
      [['Galaxy Phone', 3], ['Bengali Novel', 2], ['Smart Watch', 1]],
    );
    assert.equal(a.rows[0].price, 1000);
    assert.equal(a.rows[0].stock, 500);
    assert.deepEqual(a.products, [], 'the platform never lists the whole catalogue as a filter');
    assert.ok(a.categories.some((c: { name: string }) => c.name === 'Books'), 'every category to filter by');

    const least = await admin('most-viewed?range=7d&sort=least');
    assert.deepEqual(least.rows.map((r: { title: string }) => r.title), ['Smart Watch', 'Bengali Novel', 'Galaxy Phone']);

    const page2 = await admin('most-viewed?range=7d&limit=2&page=2');
    assert.deepEqual([page2.pages, page2.rows.length, page2.rows[0].title], [2, 1, 'Smart Watch']);

    const books = await admin(`most-viewed?range=7d&category=${categories.books}`);
    assert.deepEqual([books.totals.views, books.rows.map((r: { title: string }) => r.title)], [2, ['Bengali Novel']]);

    // A seller still sees only their own shop.
    assert.equal((await get('product-views?range=7d')).totals.views, 4);
    assert.equal((await get('product-views?range=7d', 'books')).totals.views, 2);
  });

  it('keep current wishlist counts apart from historical additions, across shops', async () => {
    await ok('post', '/wishlist/add', 'rahim', { productId: products.phone });
    await ok('post', '/wishlist/add', 'karim', { productId: products.phone });
    await ok('post', '/wishlist/add', 'salma', { productId: products.novel });
    await ok('delete', `/wishlist/remove/${products.phone}`, 'karim'); // removed: no longer active, its addition stays
    await ok('post', '/wishlist/add', 'rahim', { productId: products.phone }); // already there: nothing new

    const a = await admin('most-wishlisted?range=7d');
    assert.equal(a.scope, 'platform');
    assert.deepEqual([a.totals.additions, a.totals.removals, a.totals.activeEntries], [3, 1, 2]);
    const phone = a.rows.find((r: { title: string }) => r.title === 'Galaxy Phone');
    assert.deepEqual([phone.activeEntries, phone.additions, phone.removals, phone.price], [1, 2, 1, 1000]);

    const least = await admin('most-wishlisted?range=7d&sort=least');
    assert.equal(least.rows.length, 2);

    // A seller can't see the other shop's product.
    const mine = await get('wishlists?range=7d');
    assert.deepEqual(mine.rows.map((r: { title: string }) => r.title), ['Galaxy Phone']);
  });

  it('sum up the dashboard: failed searches, different failed queries, views and wishlist additions', async () => {
    await search(customer('rahim'), 'galaxy');
    await search(customer('rahim'), 'iphone 17 pro max');
    await search(customer('karim'), 'iphone 17 pro max');
    await search(customer('salma'), 'gaming laptop rtx');
    await view(customer('rahim'), 'novel');
    await ok('post', '/wishlist/add', 'rahim', { productId: products.novel });

    const o = await admin('product-overview?range=30d');
    assert.equal(o.scope, 'platform');
    assert.deepEqual([o.searches.total, o.searches.failed, o.searches.uniqueFailedQueries], [4, 3, 2]);
    assert.deepEqual([o.views.total, o.wishlists.additions], [1, 1]);

    const f = await admin('failed-searches?range=30d&sort=frequent');
    assert.deepEqual(queries(f.rows), ['iphone 17 pro max', 'gaming laptop rtx']);
    assert.deepEqual(f.rows.map((r: { frequency: number }) => r.frequency), [2, 1]);
    assert.ok(Array.isArray(f.byCategory));
  });

  it('show all time from the first kept event, with nothing to compare against', async () => {
    await view(customer('rahim'), 'phone');
    await view(customer('karim'), 'phone');
    await moveAll(ProductView as unknown as mongoose.Model<unknown>, at(0));
    await view(customer('salma'), 'phone');

    const a = await admin('most-viewed?range=all');
    assert.equal(a.period.range, 'all');
    assert.equal(a.period.firstDay, SAT, 'starts on the day of the oldest view');
    assert.deepEqual([a.totals.views, a.totals.previousViews, a.totals.viewsChange], [3, 0, null]);
    assert.equal((await admin('most-viewed?range=7d')).totals.views, 1);
    assert.equal((await get('product-views?range=all')).totals.views, 3, 'sellers get all time too');
  });

  it('keep the figures of a deleted product, without inventing its details', async () => {
    await view(customer('rahim'), 'watch');
    await view(customer('karim'), 'watch');
    await ok('post', '/wishlist/add', 'rahim', { productId: products.watch });
    await Product.deleteOne({ _id: products.watch });

    const v = await admin('most-viewed?range=7d');
    const row = v.rows.find((r: { productId: string }) => r.productId === products.watch);
    assert.deepEqual([row.title, row.views, row.price, row.stock, row.listed], ['Deleted product', 2, null, null, false]);
    const w = await admin('most-wishlisted?range=7d');
    const wrow = w.rows.find((r: { productId: string }) => r.productId === products.watch);
    assert.deepEqual([wrow.additions, wrow.activeEntries], [1, 0]);
  });

  it('refuse everyone but admins, and bad parameters', async () => {
    for (const path of ['product-overview', 'most-viewed', 'most-wishlisted', 'failed-searches', 'product-export?section=wishlists']) {
      assert.equal((await call('get', `/admin/analytics/${path}`)).status, 401, `${path} without a token`);
      assert.equal((await call('get', `/admin/analytics/${path}`, 'rahim')).status, 403, `${path} as a customer`);
      assert.equal((await call('get', `/admin/analytics/${path}`, 'gadget')).status, 403, `${path} as a seller`);
    }
    assert.equal((await call('get', '/admin/analytics/most-viewed?sort=popular', 'admin')).status, 400);
    assert.equal((await call('get', '/admin/analytics/most-viewed?product=nope', 'admin')).status, 400);
    assert.equal((await call('get', '/admin/analytics/most-wishlisted?range=forever', 'admin')).status, 400);
    assert.equal((await call('get', '/admin/analytics/product-overview?range=all&from=2026-01-01', 'admin')).status, 400);
  });

  it('export platform CSVs without any customer', async () => {
    await view(customer('rahim'), 'phone');
    const res = await call('get', '/admin/analytics/product-export?section=product-views&range=7d', 'admin');
    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /text\/csv/);
    assert.match(res.text, /Galaxy Phone/);
    assert.doesNotMatch(res.text, /rahim|example\.com/i);
  });
});
