// Price-drop and low-stock alerts for customers (docs/CUSTOMER_ALERTS.md): when one is made, that none comes
// twice or is missed, the preferences, the emails, the saved cart, and what the cart and wishlist show.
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
  IMAGE_HASHING_ENABLED: 'false', // else an edited listing waits for its photos to be compared
});
for (const name of ['EMAIL_SECURE', 'JWT_SECRET', 'RATE_LIMIT_STORE', 'EMAIL_WORKER', 'STOCK_ALERT_EMAILS', 'CUSTOMER_ALERT_EMAILS']) delete process.env[name];

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Category } = await import('../src/models/Category.js');
const { default: Order } = await import('../src/models/Order.ts');
const { default: Cart } = await import('../src/models/Cart.ts');
const { default: Wishlist } = await import('../src/models/Wishlist.ts');
const { default: Campaign } = await import('../src/models/Campaign.ts');
const { default: CampaignProduct } = await import('../src/models/CampaignProduct.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { default: Notification } = await import('../src/models/Notification.ts');
const { default: NotificationPreference } = await import('../src/models/NotificationPreference.ts');
const { processEmailQueue } = await import('../src/services/emailService.ts');
const { baselineCustomerAlerts, checkCustomerAlerts, sweepCustomerAlerts } = await import('../src/services/customerAlerts.ts');

const PASSWORD = 'Secret123';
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
const call = (method: Method, url: string, who?: Who) => {
  const req = request(app)[method](`/api/v1${url}`);
  return who ? req.set('Authorization', `Bearer ${tokens[who]}`) : req;
};
const ok = async (method: Method, url: string, who: Who | undefined, body?: object) => {
  const res = await (body ? call(method, url, who).send(body) : call(method, url, who));
  assert.ok(res.status < 300, `${method} ${url}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
const refused = async (status: number, method: Method, url: string, who?: Who, body?: object) => {
  const res = await (body ? call(method, url, who).send(body) : call(method, url, who));
  assert.equal(res.status, status, `${method} ${url}: ${JSON.stringify(res.body)}`);
  return res.body;
};

const product = (extra: Record<string, unknown> = {}) =>
  Product.create({ title: 'Samsung Galaxy S25', brand: 'Samsung', category: 'phones', price: 85000, stock: 50, image: 'https://example.com/p.jpg', seller: ids.gazi, ...extra });

/** Waits for what a request started in the background, and for the emails. */
const settle = async () => {
  await new Promise((r) => setTimeout(r, 150));
  await processEmailQueue();
};
const edit = async (id: unknown, body: object, who: Who = 'gazi') => {
  await ok('put', `/products/${id}`, who, body);
  await settle();
};
const wish = (who: Who, id: unknown) => ok('post', '/wishlist/add', who, { productId: String(id) });
const setCart = (who: Who, ...list: unknown[]) => ok('put', '/cart', who, { items: list.map((id) => ({ productId: String(id), quantity: 1 })) });
const buy = async (who: Who, id: unknown, quantity: number) => {
  const addressId = String(((await User.findById(ids[who]).lean()) as unknown as { addresses: { _id: unknown }[] }).addresses[0]._id);
  const { order } = await ok('post', '/orders', who, { items: [{ productId: String(id), quantity }], addressId, paymentMethod: 'cod' });
  await settle();
  return String(order.id);
};

interface Seen {
  id: string;
  type: string;
  title: string;
  message: string;
  link: string;
  isRead: boolean;
  productId: string;
  priceDrop: { previousPrice: number; currentPrice: number; discountPercentage: number } | null;
  stockQuantity: number | null;
}
/** The price-drop and low-stock notifications of an account, oldest first. */
const told = async (who: Who): Promise<Seen[]> =>
  ((await ok('get', '/notifications?limit=50', who)).notifications as Seen[]).filter((n) => ['price_drop', 'saved_low_stock'].includes(n.type)).reverse();
const drops = async (who: Who) => (await told(who)).flatMap((n) => (n.priceDrop ? [[n.priceDrop.previousPrice, n.priceDrop.currentPrice]] : []));
const lows = async (who: Who) => (await told(who)).filter((n) => n.type === 'saved_low_stock').map((n) => n.stockQuantity);
const emailsTo = (who: Who) => inbox.filter((m) => m.to === `${who}@example.com`).flatMap((m) => /^Subject: ((?:Price|Hurry).*(?:\r?\n .*)*)/m.exec(m.raw)?.[1].replace(/\r?\n /g, ' ').trim() ?? []);

const WISH_MAIL = 'Price Drop Alert! Your Wishlist Product Is Now Cheaper';
const CART_MAIL = 'Price Drop Alert! Your Cart Product Is Now Cheaper';
const LOW_MAIL = 'Hurry! Your Saved Product Is Almost Sold Out';

let mongo: MongoMemoryServer;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  await Promise.all([User, Product, EmailJob, Notification, Order, Cart, Wishlist].map((m) => (m as mongoose.Model<unknown>).init()));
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
  await Promise.all([Product, EmailJob, Notification, Order, Cart, Wishlist, Campaign, CampaignProduct].map((m) => (m as unknown as mongoose.Model<unknown>).deleteMany({})));
  await User.updateMany({}, { $unset: { notificationPreferences: 1 } });
  // Low-stock emails are off until somebody wants them; here everybody does.
  await NotificationPreference.deleteMany({});
  await NotificationPreference.insertMany(Object.values(ids).map((userId) => ({ userId, preferences: { wishlistUpdates: { email: true } } })));
  busy = false;
  inbox.length = 0;
});

// ---------- Price drops ----------

describe('price drops', () => {
  it('tells whoever has it in the cart, with both prices, the percentage and a link', async () => {
    const p = await product();
    await setCart('rahim', p._id);
    await edit(p._id, { price: 75000 });
    const [n, ...more] = await told('rahim');
    assert.equal(more.length, 0);
    assert.equal(n.type, 'price_drop');
    assert.deepEqual(n.priceDrop, { previousPrice: 85000, currentPrice: 75000, discountPercentage: 11.76 });
    assert.equal(n.message, 'Good news! Samsung Galaxy S25 is now available at ৳75,000, down from ৳85,000 (11.76% off). Check it out before the price changes again!');
    assert.equal(n.link, `/product/${p._id}`);
    assert.equal(n.isRead, false);
    assert.deepEqual(emailsTo('rahim'), [CART_MAIL]);
    assert.deepEqual([await told('karim'), emailsTo('karim')], [[], []]);
  });

  it('tells whoever has it in the wishlist, also when an admin changes the price', async () => {
    const p = await product();
    await wish('karim', p._id);
    await edit(p._id, { price: 80000 }, 'admin');
    assert.deepEqual(await drops('karim'), [[85000, 80000]]);
    assert.deepEqual(emailsTo('karim'), [WISH_MAIL]);
  });

  it('in the cart and the wishlist: one alert, one email', async () => {
    const p = await product();
    await wish('rahim', p._id);
    await setCart('rahim', p._id);
    await edit(p._id, { price: 80000 });
    assert.equal((await told('rahim')).length, 1);
    assert.deepEqual(emailsTo('rahim'), [WISH_MAIL]);
  });

  it('a higher price, the same price, another field or only the crossed-out price is no news', async () => {
    const p = await product();
    await wish('rahim', p._id);
    await edit(p._id, { price: 90000 });
    await edit(p._id, { price: 90000 });
    await edit(p._id, { title: 'Samsung Galaxy S25 Ultra' });
    await edit(p._id, { oldPrice: 99000 });
    assert.deepEqual([await told('rahim'), emailsTo('rahim')], [[], []]);
  });

  it('a second real drop is a new alert, also after a rise', async () => {
    const p = await product();
    await wish('rahim', p._id);
    await edit(p._id, { price: 80000 });
    await edit(p._id, { price: 70000 });
    await edit(p._id, { price: 85000 });
    await edit(p._id, { price: 80000 });
    assert.deepEqual(await drops('rahim'), [[85000, 80000], [80000, 70000], [85000, 80000]]);
    assert.equal(emailsTo('rahim').length, 3);
  });

  it('not after it left the cart or the wishlist', async () => {
    const p = await product();
    await setCart('rahim', p._id);
    await setCart('rahim');
    await wish('karim', p._id);
    await ok('delete', `/wishlist/remove/${p._id}`, 'karim');
    await edit(p._id, { price: 75000 });
    assert.deepEqual([await told('rahim'), await told('karim')], [[], []]);
  });

  it('everyone who saved it gets their own; the seller isn’t told about their own product', async () => {
    const p = await product();
    await setCart('rahim', p._id);
    await wish('karim', p._id);
    await wish('gazi', p._id);
    await edit(p._id, { price: 75000 }, 'admin');
    assert.deepEqual([(await told('rahim')).length, (await told('karim')).length, (await told('gazi')).length], [1, 1, 0]);
    // A seller shops with the same account.
    const other = await product({ seller: undefined });
    await wish('gazi', other._id);
    await edit(other._id, { price: 75000 }, 'admin');
    assert.equal((await told('gazi')).length, 1);
    assert.equal((await ok('get', '/seller/inventory-alerts', 'gazi')).total, 0); // not among their stock alerts
  });

  it('drafts and sold-out products stay quiet; the drop counts once they can be bought', async () => {
    const draft = await product({ status: 'draft' });
    const gone = await product({ title: 'Sold out phone', stock: 0 });
    await Wishlist.create({ userId: ids.rahim, items: [{ productId: draft._id }, { productId: gone._id }] });
    await edit(draft._id, { price: 70000 });
    await edit(gone._id, { price: 60000 });
    assert.deepEqual(await told('rahim'), []);
    await edit(draft._id, { status: 'active' }, 'admin');
    await edit(gone._id, { stock: 30 });
    assert.deepEqual(await drops('rahim'), [[85000, 70000], [85000, 60000]]);
  });

  it('a drop made while the listing is held back is told as soon as an admin approves it', async () => {
    const p = await product();
    await wish('rahim', p._id);
    await Product.updateOne({ _id: p._id }, { $set: { price: 75000, 'moderation.status': 'pending_review' } });
    await checkCustomerAlerts([p._id]);
    await settle();
    assert.deepEqual(await drops('rahim'), [], 'nobody can buy it yet');
    await ok('post', `/admin/moderation/listings/${p._id}/approve`, 'admin', {});
    await settle();
    assert.deepEqual(await drops('rahim'), [[85000, 75000]]);
  });

  it('a deleted product leaves every cart and wishlist, and its alert opens nothing', async () => {
    const p = await product();
    await setCart('rahim', p._id);
    await edit(p._id, { price: 75000 });
    await ok('delete', `/products/${p._id}`, 'gazi');
    assert.deepEqual((await ok('get', '/cart', 'rahim')).items, []);
    const [n] = (await ok('get', '/notifications', 'rahim')).notifications;
    assert.deepEqual([n.link, n.gone], [null, true]);
  });

  it('many looks at the same moment make one alert', async () => {
    const p = await product();
    await wish('rahim', p._id);
    await Product.updateOne({ _id: p._id }, { $set: { price: 70000 } });
    await Promise.all(Array.from({ length: 12 }, () => checkCustomerAlerts([p._id])));
    await settle();
    assert.deepEqual(await drops('rahim'), [[85000, 70000]]);
    assert.equal(await EmailJob.countDocuments({ template: 'priceDrop' }), 1);
  });

  it('what nobody reported is found by the sweep, and a half-finished alert is completed without repeating it', async () => {
    const p = await product();
    await wish('rahim', p._id);
    await wish('karim', p._id);
    await Product.updateOne({ _id: p._id }, { $set: { price: 70000 } });
    await sweepCustomerAlerts({ full: true });
    assert.equal((await drops('rahim')).length, 1);
    // As if the server had stopped after telling only Rahim.
    await Notification.deleteMany({ user: ids.karim });
    await EmailJob.deleteMany({ user: ids.karim });
    await Product.updateOne({ _id: p._id }, { $set: { 'customerAlert.priceDue': true } });
    await sweepCustomerAlerts();
    await sweepCustomerAlerts();
    assert.deepEqual([(await drops('rahim')).length, (await drops('karim')).length], [1, 1]);
    assert.equal(await EmailJob.countDocuments({ template: 'priceDrop' }), 2);
  });

  it('products from before this feature start without an alert', async () => {
    const p = await product({ stock: 2 });
    await wish('rahim', p._id);
    await Product.updateOne({ _id: p._id }, { $unset: { customerAlert: 1 } });
    assert.equal(await baselineCustomerAlerts(), 1);
    await sweepCustomerAlerts({ full: true });
    assert.deepEqual(await told('rahim'), []);
    await edit(p._id, { price: 75000 });
    assert.deepEqual(await drops('rahim'), [[85000, 75000]]);
  });
});

// ---------- Flash sales ----------

describe('flash sales', () => {
  const sale = async (p: { _id: unknown }, discountValue: number, startAt = new Date(Date.now() - 1000), extra: object = {}) => {
    const endAt = new Date(Date.now() + 3_600_000);
    const campaign = await Campaign.create({ name: 'Winter Sale', slug: `winter-${Math.random()}`, campaignType: 'flash_sale', startAt, endAt, status: 'scheduled', createdBy: ids.admin });
    return CampaignProduct.create({ campaign: campaign._id, product: p._id, discountType: 'percentage', discountValue, regularPrice: 85000, campaignPrice: 85000 * (1 - discountValue / 100), startAt, endAt, live: true, ...extra });
  };

  it('one that starts by the clock is a price drop; its end and a second start at the same price are not', async () => {
    const p = await product();
    await wish('rahim', p._id);
    const entry = await sale(p, 20);
    await sweepCustomerAlerts();
    assert.deepEqual(await drops('rahim'), [[85000, 68000]]);
    await CampaignProduct.updateOne({ _id: entry._id }, { $set: { live: false } });
    await sweepCustomerAlerts();
    await CampaignProduct.updateOne({ _id: entry._id }, { $set: { live: true } });
    await sweepCustomerAlerts();
    await settle();
    assert.equal((await told('rahim')).length, 1);
    assert.deepEqual(emailsTo('rahim'), [WISH_MAIL]);
  });

  it('without sale stock left nobody is told a price they can’t get', async () => {
    const p = await product();
    await wish('rahim', p._id);
    await sale(p, 20, undefined, { allocatedStock: 5, soldQuantity: 5 });
    await sweepCustomerAlerts();
    assert.deepEqual(await told('rahim'), []);
  });
});

// ---------- Low stock ----------

describe('low stock', () => {
  it('once when orders bring it to the limit, not again while low, and again after a restock', async () => {
    const p = await product({ title: 'Apple iPhone 16', stock: 12 });
    await wish('rahim', p._id);
    await setCart('rahim', p._id);
    await buy('karim', p._id, 6); // 6
    assert.deepEqual(await told('rahim'), []);
    const order = await buy('karim', p._id, 3); // 3
    const [n] = await told('rahim');
    assert.equal(n.message, 'Only 3 units of Apple iPhone 16 are remaining! Complete your purchase before it goes out of stock.');
    assert.deepEqual([n.type, n.stockQuantity, n.priceDrop, n.link], ['saved_low_stock', 3, null, `/product/${p._id}`]);
    await buy('karim', p._id, 1); // 2
    await edit(p._id, { stock: 4 });
    await edit(p._id, { stock: 1 });
    assert.deepEqual(await lows('rahim'), [3]);
    await edit(p._id, { stock: 20 });
    await edit(p._id, { stock: 5 }); // at the limit counts
    assert.deepEqual(await lows('rahim'), [3, 5]);
    await ok('post', `/orders/${order}/cancel`, 'karim', { reason: 'changed_mind' }); // 8: enough again
    await settle();
    await edit(p._id, { stock: 4 });
    assert.deepEqual(await lows('rahim'), [3, 5, 4]);
    assert.deepEqual(emailsTo('rahim'), [LOW_MAIL, LOW_MAIL, LOW_MAIL]);
    assert.deepEqual(emailsTo('karim'), []);
  });

  it('uses the product’s own limit; straight to 0 and back to a few is not “running low”', async () => {
    const p = await product({ stock: 40, lowStockThreshold: 20 });
    await wish('rahim', p._id);
    await edit(p._id, { stock: 18 });
    assert.deepEqual(await lows('rahim'), [18]);
    const q = await product({ title: 'Other', stock: 40 });
    await wish('karim', q._id);
    await edit(q._id, { stock: 0 });
    await edit(q._id, { stock: 3 });
    assert.deepEqual(await told('karim'), []);
  });

  it('what a customer bought is not in their cart any more, so they aren’t hurried to buy it', async () => {
    const p = await product({ stock: 8 });
    await setCart('rahim', p._id);
    await setCart('karim', p._id);
    await buy('rahim', p._id, 5);
    assert.deepEqual([await lows('rahim'), await lows('karim')], [[], [3]]);
    assert.deepEqual((await ok('get', '/cart', 'rahim')).items, []);
  });

  it('a low price and low stock together: one alert for each', async () => {
    const p = await product();
    await wish('rahim', p._id);
    await edit(p._id, { price: 70000, stock: 2 });
    assert.deepEqual((await told('rahim')).map((n) => n.type).sort(), ['price_drop', 'saved_low_stock']);
  });
});

// ---------- Preferences ----------

describe('preferences', () => {
  // The settings themselves: test/notificationPreferences.test.ts.
  const prefer = (who: Who, body: object) => ok('patch', '/notifications/preferences', who, body);
  const OFF = { inApp: false, email: false };

  it('each kind of alert can be switched off by itself', async () => {
    const p = await product();
    await wish('rahim', p._id);
    await wish('karim', p._id);
    await prefer('rahim', { priceDropAlerts: OFF });
    await prefer('karim', { wishlistUpdates: OFF });
    await edit(p._id, { price: 70000, stock: 2 });
    assert.deepEqual((await told('rahim')).map((n) => n.type), ['saved_low_stock']);
    assert.deepEqual((await told('karim')).map((n) => n.type), ['price_drop']);
    assert.deepEqual([emailsTo('rahim'), emailsTo('karim')], [[LOW_MAIL], [WISH_MAIL]]);
  });

  it('email and the site are independent of each other', async () => {
    const p = await product();
    await wish('rahim', p._id);
    await wish('karim', p._id);
    await prefer('rahim', { priceDropAlerts: { email: false } });
    await prefer('karim', { priceDropAlerts: { inApp: false } });
    await edit(p._id, { price: 70000 });
    assert.deepEqual([(await told('rahim')).length, emailsTo('rahim').length], [1, 0]);
    assert.deepEqual([(await told('karim')).length, emailsTo('karim').length], [0, 1]);
  });
});

// ---------- Emails ----------

describe('emails', () => {
  it('show the photo, the prices and the links', async () => {
    const p = await product({ title: 'Phone <b>"X"</b>' });
    await wish('rahim', p._id);
    await edit(p._id, { price: 75000 });
    const job = await EmailJob.findOne({ template: 'priceDrop' }).lean();
    assert.deepEqual([job?.type, job?.status, job?.bulk], ['price_drop', 'sent', true]);
    const { renderEmail } = await import('../src/views/emails/index.ts');
    const { html, text } = renderEmail('priceDrop', { name: 'Rahim', userId: '1', savedIn: 'wishlist', productId: String(p._id), title: 'Phone <b>"X"</b>', image: 'https://example.com/p.jpg', previousPrice: 85000, currentPrice: 75000, discountPercentage: 11.76 });
    for (const part of ['https://example.com/p.jpg', `https://shop.example.com/product/${p._id}`, '৳85,000', '৳75,000', '/settings/notifications', 'Shop Now']) assert.ok(html.includes(part), part);
    assert.ok(!html.includes('<b>"X"'));
    assert.match(text, /Previous price: ৳85,000\nNew price: ৳75,000/);
  });

  it('a failed one is tried again, and dropped when it isn’t true or wanted any more', async () => {
    const p = await product();
    for (const who of ['rahim', 'karim', 'gazi'] as const) await wish(who, p._id);
    const cheap = await product({ title: 'Own', seller: undefined });
    await wish('gazi', cheap._id);
    busy = true;
    await edit(p._id, { price: 70000 });
    await edit(cheap._id, { price: 70000 }, 'admin');
    assert.deepEqual(await EmailJob.distinct('status', { template: 'priceDrop' }), ['pending']);
    assert.equal((await told('rahim')).length, 1); // on the site at once
    busy = false;
    await ok('delete', `/wishlist/remove/${p._id}`, 'rahim');
    await ok('patch', '/notifications/preferences', 'karim', { priceDropAlerts: { email: false } });
    await EmailJob.updateMany({}, { $set: { nextAttemptAt: new Date(0) } });
    await processEmailQueue();
    assert.deepEqual([emailsTo('rahim'), emailsTo('karim'), emailsTo('gazi')], [[], [], [WISH_MAIL]]);
    assert.equal(await EmailJob.countDocuments({ status: 'pending' }), 0);
  });

  it('a price that went up again before sending is not announced by email', async () => {
    const p = await product();
    await wish('rahim', p._id);
    busy = true;
    await edit(p._id, { price: 70000 });
    await edit(p._id, { price: 90000 });
    busy = false;
    await EmailJob.updateMany({}, { $set: { nextAttemptAt: new Date(0) } });
    await processEmailQueue();
    assert.deepEqual(emailsTo('rahim'), []);
  });

  it('CUSTOMER_ALERT_EMAILS=off: only on the site', async () => {
    process.env.CUSTOMER_ALERT_EMAILS = 'off';
    try {
      const p = await product();
      await wish('rahim', p._id);
      await edit(p._id, { price: 70000 });
      assert.deepEqual([(await told('rahim')).length, await EmailJob.countDocuments()], [1, 0]);
    } finally {
      delete process.env.CUSTOMER_ALERT_EMAILS;
    }
  });
});

// ---------- The cart and the wishlist ----------

describe('cart', () => {
  it('is saved per account, with the product as it is now', async () => {
    const p = await product();
    const saved = await ok('put', '/cart', 'rahim', { items: [{ productId: String(p._id), quantity: 2 }, { productId: String(p._id), quantity: 1 }, { productId: 'f'.repeat(24), quantity: 1 }] });
    assert.equal(saved.items.length, 1);
    assert.equal(saved.items[0].quantity, 3);
    await edit(p._id, { price: 80000 });
    const [line] = (await ok('get', '/cart', 'rahim')).items;
    assert.deepEqual([line.productId, line.title, line.price, line.quantity], [String(p._id), 'Samsung Galaxy S25', 80000, 3]);
    const again = (await ok('put', '/cart', 'rahim', { items: [{ productId: String(p._id), quantity: 5 }] })).items[0];
    assert.equal(again.addedAt, line.addedAt);
    assert.deepEqual((await ok('get', '/cart', 'karim')).items, []);
  });

  it('refuses guests, prices and wrong quantities', async () => {
    const productId = 'a'.repeat(24);
    await refused(401, 'get', '/cart');
    await refused(401, 'put', '/cart', undefined, { items: [] });
    for (const item of [{ productId, quantity: 1, price: 1 }, { productId, quantity: 0 }, { productId, quantity: 1.5 }, { productId: { $ne: '' }, quantity: 1 }, { productId: 'x', quantity: 1 }])
      await refused(400, 'put', '/cart', 'rahim', { items: [item] });
    await refused(400, 'put', '/cart', 'rahim', { items: [], userId: String(ids.karim) });
  });

  it('the current prices come with what dropped and what is left, also for guests', async () => {
    const p = await product();
    const q = await product({ title: 'Steady' });
    await edit(p._id, { price: 75000, stock: 3 });
    const { prices } = await ok('post', '/cart/prices', undefined, { items: [p, q].map((x) => ({ productId: String(x._id), quantity: 1 })) });
    const of = (x: { _id: unknown }) => prices.find((l: { productId: string }) => l.productId === String(x._id));
    assert.deepEqual([of(p).price, of(p).stock, of(p).lowStock, of(p).status], [75000, 3, true, 'available']);
    assert.deepEqual([of(p).priceDrop.previousPrice, of(p).priceDrop.discountPercentage], [85000, 11.76]);
    assert.deepEqual([of(q).stock, of(q).lowStock, of(q).priceDrop], [50, false, null]);
    await edit(p._id, { price: 85000 });
    assert.equal((await ok('post', '/cart/prices', undefined, { items: [{ productId: String(p._id), quantity: 1 }] })).prices[0].priceDrop, null);
  });

  it('an order costs what the product costs now, whatever the cart said', async () => {
    const p = await product();
    await setCart('rahim', p._id);
    await edit(p._id, { price: 75000 });
    const order = await buy('rahim', p._id, 1);
    assert.equal((await ok('get', `/orders/${order}`, 'rahim')).order.items[0].price, 75000);
  });
});

describe('wishlist', () => {
  it('shows a drop since it was saved, and low stock', async () => {
    const p = await product({ title: 'Sony WH-1000XM5', price: 35000 });
    await edit(p._id, { price: 34000 });
    await wish('rahim', p._id);
    const item = async () => (await ok('get', '/wishlist', 'rahim')).items[0];
    assert.deepEqual([(await item()).priceDrop, (await item()).lowStock], [null, false]); // it was cheaper already
    await edit(p._id, { price: 29000, stock: 4 });
    const now = await item();
    assert.deepEqual([now.priceDrop.previousPrice, now.priceDrop.discountPercentage, now.product.price, now.lowStock], [34000, 14.71, 29000, true]);
    assert.equal(JSON.stringify(now).includes('customerAlert'), false);
    await edit(p._id, { stock: 0 });
    assert.equal((await item()).lowStock, false);
  });
});

// ---------- Privacy ----------

describe('notifications', () => {
  it('belong to one account: nobody else can see, read or delete them', async () => {
    const p = await product();
    await wish('rahim', p._id);
    await edit(p._id, { price: 70000 });
    const [n] = await told('rahim');
    await refused(404, 'patch', `/notifications/${n.id}/read`, 'karim');
    await refused(404, 'delete', `/notifications/${n.id}`, 'karim');
    assert.equal((await ok('get', '/notifications/unread-count', 'rahim')).unread, 1);
    await ok('patch', `/notifications/${n.id}/read`, 'rahim');
    assert.equal((await ok('get', '/notifications/unread-count', 'rahim')).unread, 0);
    await edit(p._id, { price: 60000 });
    await ok('patch', '/notifications/mark-all-read', 'rahim');
    assert.ok((await told('rahim')).every((x) => x.isRead));
  });

  it('a product reply never shows what is remembered for the alerts', async () => {
    const p = await product();
    for (const [url, who] of [[`/products/${p._id}`, undefined], ['/products', undefined], ['/seller/products', 'gazi']] as const) {
      assert.equal(JSON.stringify(await ok('get', url, who)).includes('customerAlert'), false, url);
    }
  });

  it('blocked and closing accounts are told nothing', async () => {
    const p = await product();
    await wish('rahim', p._id);
    await User.updateOne({ _id: ids.rahim }, { $set: { isActive: false } });
    await edit(p._id, { price: 70000 });
    await User.updateOne({ _id: ids.rahim }, { $set: { isActive: true } });
    assert.deepEqual([await told('rahim'), emailsTo('rahim')], [[], []]);
  });
});
