// Advanced Store Analytics (docs/SELLER_ANALYTICS.md): categories, busy hours, order locations and customer growth,
// checked against orders made through the real endpoints (placed, delivered, paid, cancelled, refunded) and then
// moved to known times; the seller only ever sees their own shop; and a large shop stays fast.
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
  ORDER_CANCEL_RATE_LIMIT: '100000',
  ORDER_PLACE_RATE_LIMIT: '100000',
  SELLER_ANALYTICS_RATE_LIMIT: '100000',
  RATE_LIMIT_MAX_REQUESTS: '100000',
});
for (const name of ['EMAIL_HOST', 'EMAIL_USER', 'EMAIL_PASS', 'CLIENT_URL', 'JWT_SECRET']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Category } = await import('../src/models/Category.js');
const { default: Order } = await import('../src/models/Order.ts');
const { default: CommissionSettings } = await import('../src/models/CommissionSettings.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { DAY_MS } = await import('../src/utils/days.ts');

type Who = 'rahim' | 'karim' | 'nadia' | 'tanvir' | 'gadget' | 'books' | 'admin';
type Name = 'phone' | 'watch' | 'buds' | 'guide' | 'novel';
const ids = {} as Record<Who, string>;
const tokens = {} as Record<Who, string>;
const addresses = {} as Record<Who, string>;
const products = {} as Record<Name, string>;
const PASSWORD = 'Secret123';
const place = (state: string, city: string, street = 'House 12, Road 5') => ({ state, city, street });
const PEOPLE: Record<Who, { role: string; shop?: string; at?: { state: string; city: string; street: string } }> = {
  rahim: { role: 'customer', at: place('Dhaka', 'Mirpur', 'House 7, Road 2, Mirpur 10') },
  nadia: { role: 'customer', at: place('Dhaka', 'Dhanmondi') },
  karim: { role: 'customer', at: place('Chittagong', 'Agrabad') },
  // Typed something that names no district.
  tanvir: { role: 'customer', at: place('N/A', 'Somewhere') },
  gadget: { role: 'seller', shop: 'Gadget House' },
  books: { role: 'seller', shop: 'Book Corner' },
  admin: { role: 'admin' },
};
const MODELS = [User, Product, Category, Order, CommissionSettings, EmailJob] as unknown as mongoose.Model<unknown>[];

type Method = 'get' | 'post' | 'patch' | 'put';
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
const wait = () => new Promise((r) => setTimeout(r, 10));
const settled = async () => {
  for (let i = 0; i < 300 && (await Order.exists({ 'pendingEmails.0': { $exists: true } })); i++) await wait();
};

// ---------- A known week, in Bangladesh time ----------

const DHAKA = 6 * 3_600_000;
const dayStr = (t: number) => new Date(t + DHAKA).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => dayStr(Date.parse(`${day}T00:00:00Z`) - DHAKA + n * DAY_MS);
/** A Saturday about six weeks ago: the week Sat → Fri is the period, the week before it the previous one. */
const SAT = (() => {
  let d = dayStr(Date.now() - 42 * DAY_MS);
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 6) d = addDays(d, -1);
  return d;
})();
const FRI = addDays(SAT, 6);
const WEEK = `range=custom&from=${SAT}&to=${FRI}`;
/** That week's day (0 = Saturday) at a Bangladesh clock time; negative days are the week before. */
const at = (day: number, h: number, m = 0) => new Date(Date.parse(`${addDays(SAT, day)}T00:00:00Z`) - DHAKA + (h * 60 + m) * 60_000);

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
  for (const [who, { role, shop, at: where }] of Object.entries(PEOPLE) as [Who, (typeof PEOPLE)[Who]][]) {
    const user = await User.create({
      name: `${who[0].toUpperCase()}${who.slice(1)} Test`,
      email: `${who}@example.com`,
      password: PASSWORD,
      role,
      phone: '+8801712345678',
      isEmailVerified: true,
      addresses: [{ fullName: `${who} Person`, phone: '+8801712345678', street: where?.street ?? 'House 1', city: where?.city ?? 'Dhaka', state: where?.state ?? 'Dhaka', postalCode: '1212', country: 'Bangladesh', isDefault: true }],
      ...(shop && { seller: { shopName: shop, slug: shop.toLowerCase().replace(' ', '-'), status: 'approved', businessType: 'individual', appliedAt: new Date() } }),
    });
    ids[who] = String(user._id);
    addresses[who] = String((user.addresses as unknown as { _id: unknown }[])[0]._id);
    const res = await request(app).post('/api/v1/auth/login').send({ email: `${who}@example.com`, password: PASSWORD });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[who] = res.body.data.accessToken;
  }
  const electronics = await Category.create({ name: 'Electronics', slug: 'electronics' });
  await Category.create({ name: 'Phones', slug: 'phones', parentId: electronics._id });
  await Category.create({ name: 'Wearables', slug: 'wearables', parentId: electronics._id });
  await Category.create({ name: 'Books', slug: 'books' });
  const make = async (name: Name, title: string, price: number, category: string, seller: Who) => {
    const p = await Product.create({ title, brand: 'Generic', category, price, stock: 500, image: `https://example.com/${name}.jpg`, seller: ids[seller] });
    products[name] = String(p._id);
  };
  await make('phone', 'Galaxy Phone', 1000, 'phones', 'gadget');
  await make('watch', 'Smart Watch', 300, 'wearables', 'gadget');
  await make('buds', 'Earbuds', 200, 'wearables', 'gadget');
  await make('guide', 'Gadget Guide Book', 150, 'books', 'gadget');
  await make('novel', 'Bengali Novel', 500, 'books', 'books');
  await ok('put', '/admin/commission', 'admin', { platformRate: 10 });
});

// ---------- Orders through the real endpoints ----------

const order = async (who: Who, cart: Partial<Record<Name, number>>) => {
  const items = Object.entries(cart).map(([name, quantity]) => ({ productId: products[name as Name], quantity }));
  const { order: o } = await ok('post', '/orders', who, { items, addressId: addresses[who], paymentMethod: 'cod' });
  await settled();
  return o.id as string;
};
const STEPS = ['confirmed', 'processing', 'packed', 'shipped', 'out_for_delivery', 'delivered'];
const sellersOf = (cart: Partial<Record<Name, number>>) => [...new Set(Object.keys(cart).map((n) => (n === 'novel' ? 'books' : 'gadget')))] as Who[];
/** Placed, delivered by each shop, and the cash recorded by an admin. */
const paid = async (who: Who, cart: Partial<Record<Name, number>>) => {
  const id = await order(who, cart);
  for (const s of sellersOf(cart)) for (const status of STEPS) await ok('patch', `/seller/orders/${id}/status`, s, { status });
  await ok('patch', `/orders/${id}/payment`, 'admin', { status: 'paid' });
  await settled();
  return id;
};
/** Moves an order to a time: placed then (and paid then, when it was). */
const when = async (id: string, date: Date) => {
  const o = await Order.findById(id).lean();
  await Order.collection.updateOne({ _id: new mongoose.Types.ObjectId(id) }, { $set: { createdAt: date, ...(o?.paidAt && { paidAt: date }) } });
};
const get = async (path: string, who: Who = 'gadget') => (await ok('get', `/seller/analytics/${path}`, who)).analytics;

// ---------- Categories ----------

describe('category performance', () => {
  it('counts the seller’s own products by category, each order once per category, without cancelled or refunded items', async () => {
    const a = await paid('rahim', { phone: 1, watch: 1, guide: 1 });
    const b = await paid('karim', { watch: 2, buds: 1 });
    const c = await order('nadia', { phone: 1 });
    await ok('post', `/orders/${c}/cancel`, 'nadia', { reason: 'changed_mind' });
    const d = await paid('tanvir', { buds: 1 });
    await ok('post', `/admin/orders/${d}/cancel`, 'admin', { reason: 'customer_request', override: true, description: 'Returned', items: [{ productId: products.buds, quantity: 1 }] });
    await paid('rahim', { novel: 1 }); // another shop
    for (const id of [a, b, c, d]) await when(id, at(1, 12));

    const main = await get(`categories?${WEEK}`);
    const pick = (list: { name: string }[]) => list.map((x: Record<string, unknown>) => [x.name, x.products, x.productsSold, x.unitsSold, x.orders, x.revenue, x.share, x.averagePerProduct]);
    assert.deepEqual(pick(main.categories), [
      ['Electronics', 3, 3, 5, 2, 2100, 93.3, 700],
      ['Books', 1, 1, 1, 1, 150, 6.7, 150],
    ]);
    assert.deepEqual(main.totals, { revenue: 2250, unitsSold: 6, orders: 2, products: 4 });
    assert.doesNotMatch(JSON.stringify(main), /Bengali Novel/);

    const exact = await get(`categories?${WEEK}&level=exact&sort=units`);
    assert.deepEqual(
      exact.categories.map((x: { name: string; path: string[]; unitsSold: number; orders: number; revenue: number }) => [x.path.join(' > '), x.unitsSold, x.orders, x.revenue]),
      [
        ['Electronics > Wearables', 4, 2, 1100],
        ['Electronics > Phones', 1, 1, 1000],
        ['Books', 1, 1, 150],
      ],
    );
    const byOrders = await get(`categories?${WEEK}&level=exact&sort=orders`);
    assert.equal(byOrders.categories[0].name, 'Wearables');
    const byAverage = await get(`categories?${WEEK}&level=exact&sort=average`);
    assert.equal(byAverage.categories[0].name, 'Phones');

    // The other shop sees only its own.
    const books = await get(`categories?range=30d`, 'books');
    assert.deepEqual(books.categories.map((x: { name: string; revenue: number }) => [x.name, x.revenue]), [['Books', 500]]);
  });

  it('shows a shop without sales its categories with zeros', async () => {
    const a = await get(`categories?${WEEK}`);
    assert.deepEqual(a.categories.map((x: { name: string; products: number; revenue: number; share: number }) => [x.name, x.products, x.revenue, x.share]), [
      ['Books', 1, 0, 0],
      ['Electronics', 3, 0, 0],
    ]);
    assert.deepEqual(a.totals, { revenue: 0, unitsSold: 0, orders: 0, products: 4 });
  });
});

// ---------- Busy hours ----------

describe('busy hours', () => {
  it('puts each order in its Bangladesh day and 3-hour slot, by when it was placed', async () => {
    // Saturday evening, twice in the same slot.
    await when(await paid('rahim', { phone: 1 }), at(0, 18, 10));
    await when(await paid('nadia', { watch: 1 }), at(0, 19, 40));
    // Either side of Monday midnight: 00:10 on Tuesday is still Monday in UTC.
    await when(await paid('karim', { buds: 1 }), at(2, 23, 50));
    await when(await order('karim', { buds: 2 }), at(3, 0, 10)); // not paid yet: an order, no sales
    // Cancelled: not counted. Outside the week: not counted.
    const gone = await order('tanvir', { phone: 1 });
    await ok('post', `/orders/${gone}/cancel`, 'tanvir', { reason: 'changed_mind' });
    await when(gone, at(4, 10));
    await when(await paid('tanvir', { watch: 1 }), at(-1, 12));

    const b = await get(`busy-hours?${WEEK}`);
    assert.deepEqual(b.days, ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']);
    assert.deepEqual(b.slots, [0, 3, 6, 9, 12, 15, 18, 21]);
    assert.deepEqual(b.cells[0][6], { orders: 2, sales: 1300 });
    assert.deepEqual(b.cells[2][7], { orders: 1, sales: 200 });
    assert.deepEqual(b.cells[3][0], { orders: 1, sales: 0 });
    // Every other cell is there, at zero.
    const filled = b.cells.flat().filter((c: { orders: number }) => c.orders).length;
    assert.equal(b.cells.length * b.cells[0].length, 56);
    assert.equal(filled, 3);
    assert.deepEqual(b.totals, { orders: 4, sales: 1500 });
    assert.deepEqual(b.insights, { busiestDay: 0, quietestDay: 1, busiestSlot: 6, peak: { day: 0, slot: 6, orders: 2 }, averagePerHour: Math.round((4 / 168) * 100) / 100 });
    assert.equal(b.timezone, 'Asia/Dhaka');
  });

  it('is all zeros with no orders', async () => {
    const b = await get('busy-hours?range=7d');
    assert.ok(b.cells.flat().every((c: { orders: number; sales: number }) => c.orders === 0 && c.sales === 0));
    assert.deepEqual(b.insights, { busiestDay: null, quietestDay: null, busiestSlot: null, peak: null, averagePerHour: 0 });
  });
});

// ---------- Locations ----------

describe('order locations', () => {
  const setUp = async () => {
    for (const [who, cart] of [['rahim', { phone: 1 }], ['rahim', { watch: 1 }], ['nadia', { buds: 1 }], ['karim', { watch: 2 }], ['tanvir', { guide: 1 }]] as [Who, Partial<Record<Name, number>>][])
      await when(await paid(who, cart), at(2, 15));
  };

  it('groups paid orders by district and division, with unique customers, and keeps addresses out', async () => {
    await setUp();
    const l = await get(`locations?${WEEK}`);
    assert.deepEqual(
      l.rows.map((r: { label: string; orders: number; customers: number; revenue: number; share: number }) => [r.label, r.orders, r.customers, r.revenue, r.share]),
      [
        ['Dhaka', 3, 2, 1500, 66.7],
        ['Chattogram', 1, 1, 600, 26.7],
        ['N/A (not a recognised district)', 1, 1, 150, 6.7],
      ],
    );
    assert.deepEqual(l.summary, { orders: 5, revenue: 2250, customers: 4, locations: 3, mostActiveCity: 'Mirpur, Dhaka', mostActiveDistrict: 'Dhaka', unmappedOrders: 1 });
    assert.deepEqual(
      l.points.map((p: { district: string; division: string; orders: number; customers: number; revenue: number }) => [p.district, p.division, p.orders, p.customers, p.revenue]).sort(),
      [
        ['Chattogram', 'Chattogram', 1, 1, 600],
        ['Dhaka', 'Dhaka', 3, 2, 1500],
      ],
    );
    assert.ok(l.points.every((p: { lat: number; lng: number }) => p.lat > 20 && p.lat < 27 && p.lng > 88 && p.lng < 93));
    assert.doesNotMatch(JSON.stringify(l), /House|Road|8801712345678|Person|rahim|1212/);

    const div = await get(`locations?${WEEK}&groupBy=division&sort=revenue`);
    assert.deepEqual(div.rows.map((r: { label: string; orders: number }) => [r.label, r.orders]), [
      ['Dhaka Division', 3],
      ['Chattogram Division', 1],
      ['N/A (division not known)', 1],
    ]);
    const cities = await get(`locations?${WEEK}&groupBy=city&division=Dhaka&sort=customers`);
    assert.deepEqual(cities.rows.map((r: { label: string; customers: number }) => [r.label, r.customers]), [
      // Same number of customers: the one with more sales first.
      ['Mirpur, Dhaka', 1],
      ['Dhanmondi, Dhaka', 1],
    ]);
    assert.deepEqual(cities.options.districts, [{ name: 'Dhaka', division: 'Dhaka' }]);
    assert.equal(cities.summary.customers, 2);
    const one = await get(`locations?${WEEK}&groupBy=city&city=mirpur`);
    assert.deepEqual([one.summary.orders, one.rows[0].label], [2, 'Mirpur, Dhaka']);
    const paged = await get(`locations?${WEEK}&limit=1&page=2`);
    assert.deepEqual([paged.page, paged.pages, paged.total, paged.rows[0].label], [2, 3, 3, 'Chattogram']);
  });

  it('leaves out cancelled and fully refunded orders, and other shops’ orders', async () => {
    const gone = await paid('karim', { phone: 1 });
    await ok('post', `/admin/orders/${gone}/cancel`, 'admin', { reason: 'customer_request', override: true, description: 'Returned', items: [{ productId: products.phone, quantity: 1 }] });
    await paid('karim', { novel: 1 });
    const l = await get('locations?range=7d');
    assert.equal(l.summary.orders, 0);
    assert.equal((await get('locations?range=7d', 'books')).summary.orders, 1);
  });
});

// ---------- Customers ----------

describe('customer growth', () => {
  it('tells new from returning customers per shop, and compares with the week before', async () => {
    // The week before: Karim and Tanvir buy here; Rahim buys from the other shop only.
    await when(await paid('karim', { phone: 1 }), at(-3, 11));
    await when(await paid('tanvir', { watch: 1 }), at(-2, 11));
    await when(await paid('rahim', { novel: 1 }), at(-2, 12));
    // This week: Rahim's first order here, Karim again, Nadia twice; a cancelled order counts for nobody.
    await when(await paid('rahim', { buds: 1 }), at(1, 10));
    await when(await paid('karim', { watch: 1 }), at(2, 10));
    await when(await paid('nadia', { phone: 1 }), at(2, 20));
    await when(await paid('nadia', { buds: 2 }), at(5, 9));
    const gone = await order('tanvir', { phone: 1 });
    await ok('post', `/orders/${gone}/cancel`, 'tanvir', { reason: 'changed_mind' });
    await when(gone, at(3, 9));

    const g = await get(`customer-growth?${WEEK}`);
    assert.deepEqual(g.summary, {
      totalCustomers: 4,
      activeCustomers: 3,
      newCustomers: 2,
      returningCustomers: 1,
      previousCustomers: 2,
      growthRate: 50,
      repeatPurchaseRate: 33.3,
      multiOrderCustomers: 1,
      averageOrdersPerCustomer: 1.33,
      averageRevenuePerCustomer: Math.round(((200 + 300 + 1000 + 400) / 3) * 100) / 100,
    });
    assert.equal(g.unit, 'day');
    assert.deepEqual(
      g.points.map((p: { newCustomers: number; returningCustomers: number; totalCustomers: number }) => [p.newCustomers, p.returningCustomers, p.totalCustomers]),
      [
        [0, 0, 2],
        [1, 0, 3],
        [1, 1, 4],
        [0, 0, 4],
        [0, 0, 4],
        [0, 1, 4],
        [0, 0, 4],
      ],
    );
    assert.equal(g.topRepeatCustomers.length, 1);
    assert.match(g.topRepeatCustomers[0].label, /^Customer [0-9A-F]{6}$/);
    assert.deepEqual([g.topRepeatCustomers[0].orders, g.topRepeatCustomers[0].revenue], [2, 1400]);
    assert.doesNotMatch(JSON.stringify(g), new RegExp(`${ids.nadia}|Nadia|nadia`));

    // For the other shop, Rahim was a customer the week before and isn't now.
    const b = await get(`customer-growth?${WEEK}`, 'books');
    assert.deepEqual([b.summary.activeCustomers, b.summary.previousCustomers, b.summary.growthRate, b.summary.repeatPurchaseRate], [0, 1, -100, null]);
  });

  it('is safe with no customers', async () => {
    const g = await get('customer-growth?range=30d');
    assert.deepEqual([g.summary.totalCustomers, g.summary.growthRate, g.summary.repeatPurchaseRate, g.summary.averageRevenuePerCustomer], [0, 0, null, 0]);
    assert.equal(g.points.length, 30);
  });
});

// ---------- Access, checks, downloads ----------

describe('access and checks', () => {
  it('serves only the signed-in seller’s shop', async () => {
    for (const path of ['categories', 'busy-hours', 'locations', 'customer-growth', 'export?section=categories']) {
      assert.equal((await call('get', `/seller/analytics/${path}`)).status, 401, path);
      assert.equal((await call('get', `/seller/analytics/${path}`, 'rahim')).status, 403, path);
      assert.equal((await call('get', `/seller/analytics/${path}`, 'admin')).status, 403, path);
      const sep = path.includes('?') ? '&' : '?';
      assert.equal((await call('get', `/seller/analytics/${path}${sep}sellerId=${ids.books}`, 'gadget')).status, 400, path);
    }
  });

  it('checks every filter', async () => {
    const bad = [
      'categories?sort=price',
      'categories?level=deep',
      `categories?range=custom&from=${FRI}&to=${SAT}`,
      'busy-hours?range=custom',
      'locations?groupBy=street',
      'locations?city=<script>',
      'locations?limit=lots',
      'locations?page=0',
      'export',
      'export?section=everything',
    ];
    for (const q of bad) assert.equal((await call('get', `/seller/analytics/${q}`, 'gadget')).status, 400, q);
  });

  it('downloads each section as CSV without personal details', async () => {
    await when(await paid('rahim', { phone: 1, guide: 1 }), at(0, 18));
    for (const section of ['categories', 'busy-hours', 'locations', 'customers']) {
      const res = await call('get', `/seller/analytics/export?section=${section}&${WEEK}`, 'gadget');
      assert.equal(res.status, 200, section);
      assert.match(res.headers['content-type'], /text\/csv/);
      assert.match(res.headers['content-disposition'], new RegExp(`attachment; filename="shopsphere-${section}-${SAT}-to-${FRI}\\.csv"`));
      assert.doesNotMatch(res.text, /House|Road|8801712345678|rahim|Rahim/);
    }
    const cats = (await call('get', `/seller/analytics/export?section=categories&${WEEK}`, 'gadget')).text;
    assert.match(cats, /Electronics,Electronics,3,1,1,1,1000,87,333\.33/);
    const busy = (await call('get', `/seller/analytics/export?section=busy-hours&${WEEK}`, 'gadget')).text;
    assert.match(busy, /Saturday,6 PM – 9 PM,1,1150/);
  });
});

// ---------- A big shop ----------

describe('a large shop', () => {
  it('answers from aggregation, quickly, for thousands of orders', async () => {
    const seller = new mongoose.Types.ObjectId(ids.gadget);
    const customers = Array.from({ length: 400 }, () => new mongoose.Types.ObjectId());
    const districts = ['Dhaka', 'Chattogram', 'Sylhet', 'Khulna', 'Rajshahi', 'Bogra', 'Comilla', 'Nowhere'];
    const start = at(0, 0).getTime();
    const N = 4000;
    const docs = Array.from({ length: N }, (_, i) => {
      const when = new Date(start + ((i * 7919) % (7 * 24 * 60)) * 60_000);
      const qty = 1 + (i % 3);
      return {
        orderNumber: `SS-LOAD-${i}`,
        user: customers[i % customers.length],
        items: [{ product: new mongoose.Types.ObjectId(i % 2 ? products.watch : products.phone), title: 'Load', price: i % 2 ? 300 : 1000, quantity: qty, seller }],
        fulfillments: [{ _id: new mongoose.Types.ObjectId(), seller, shopName: 'Gadget House', status: 'delivered', subtotal: (i % 2 ? 300 : 1000) * qty, discount: 0, commissionRate: 10, statusHistory: [] }],
        status: 'delivered',
        paymentStatus: 'paid',
        paymentMethod: 'cod',
        paidAt: when,
        createdAt: when,
        updatedAt: when,
        total: (i % 2 ? 300 : 1000) * qty,
        shippingAddress: { fullName: 'X', phone: '0', street: 'S', city: `Area ${i % 12}`, state: districts[i % districts.length], postalCode: '1', country: 'Bangladesh' },
        cancellations: [],
      };
    });
    await Order.collection.insertMany(docs);
    const expected = docs.reduce((n, d) => n + d.total, 0);

    for (const [path, check] of [
      ['categories', (a: { totals: { revenue: number; orders: number } }) => assert.deepEqual([a.totals.revenue, a.totals.orders], [expected, N])],
      ['busy-hours', (a: { totals: { orders: number; sales: number } }) => assert.deepEqual([a.totals.orders, a.totals.sales], [N, expected])],
      ['locations', (a: { summary: { orders: number; revenue: number; customers: number; unmappedOrders: number } }) => assert.deepEqual([a.summary.orders, a.summary.revenue, a.summary.customers, a.summary.unmappedOrders], [N, expected, 400, N / 8])],
      ['customer-growth', (a: { summary: { activeCustomers: number; newCustomers: number; multiOrderCustomers: number } }) => assert.deepEqual([a.summary.activeCustomers, a.summary.newCustomers, a.summary.multiOrderCustomers], [400, 400, 400])],
    ] as [string, (a: never) => void][]) {
      const t = Date.now();
      const a = await get(`${path}?${WEEK}`);
      const ms = Date.now() - t;
      check(a as never);
      assert.ok(ms < 5000, `${path} took ${ms} ms`);
    }
  });
});
