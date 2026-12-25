// Request validation tests (docs/VALIDATION.md): the middleware on its own, every route of the app
// (does it have a schema?), and real requests to each module with good and bad input.
//
//   npm test
//
// In-memory MongoDB; emails go to a fake transport and photos to a temporary folder.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it, mock } from 'node:test';
import express, { type Request, type Response, type Router } from 'express';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import * as z from 'zod';

const uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'shopsphere-validation-'));

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  OTP_SECRET: crypto.randomBytes(48).toString('hex'),
  EMAIL_HOST: 'smtp.test.local',
  EMAIL_USER: 'shop@test.local',
  EMAIL_PASS: 'fake-app-password',
  EMAIL_FROM: 'ShopSphere <shop@test.local>',
  IMAGE_STORAGE_PROVIDER: 'local',
  LOCAL_UPLOAD_DIR: uploadDir,
  REGISTER_RATE_LIMIT: '100000',
  VERIFY_OTP_RATE_LIMIT: '100000',
  RESEND_OTP_RATE_LIMIT: '100000',
  LOGIN_RATE_LIMIT: '100000',
  FORGOT_PASSWORD_RATE_LIMIT: '100000',
  VERIFY_RESET_CODE_RATE_LIMIT: '100000',
  RESET_PASSWORD_RATE_LIMIT: '100000',
  PRODUCT_WRITE_RATE_LIMIT: '100000',
  CATEGORY_WRITE_RATE_LIMIT: '100000',
  WISHLIST_WRITE_RATE_LIMIT: '100000',
  COUPON_CHECK_RATE_LIMIT: '100000',
});
delete process.env.CLIENT_URL;
delete process.env.ORDER_NOTIFY_EMAIL;

const transport = { sendMail: async (m: { to: string }) => ({ accepted: [m.to], rejected: [] }), verify: async () => true, close() {} };
mock.module('nodemailer', { defaultExport: { createTransport: () => transport }, namedExports: { createTransport: () => transport } });

const { default: app } = await import('../src/app.js');
const { errorHandler } = await import('../src/middleware/errorMiddleware.ts');
const { schemaOf, validateRequest, validated } = await import('../src/middleware/validateMiddleware.ts');
const common = await import('../src/validators/commonValidator.ts');
const { default: Banner } = await import('../src/models/Banner.js');
const { default: Category } = await import('../src/models/Category.js');
const { default: Order } = await import('../src/models/Order.ts');
const { default: Product } = await import('../src/models/Product.js');
const { default: Brand } = await import('../src/models/Brand.ts');
const { default: Subscriber } = await import('../src/models/Subscriber.js');
const { default: User } = await import('../src/models/User.js');

// ---------- The middleware ----------

describe('validateRequest', () => {
  const seen: unknown[] = [];
  const schema = {
    params: z.object({ id: common.idInUrl('Thing not found', 'NOT_FOUND', 404) }),
    query: z.object({ ...common.paging(10) }),
    body: z.strictObject({
      name: common.personName,
      tags: z.array(z.string('Tags must be texts'), 'Tags must be a list').optional(),
      address: z.strictObject({ city: z.string('City is required') }).optional(),
      code: z
        .string()
        .refine(async (v) => v !== 'taken', 'This code is taken')
        .optional(),
    }),
  };
  const small = express();
  small.use(express.json());
  small.post('/things/:id', validateRequest(schema), (req: Request, res: Response) => {
    seen.push(validated(req, schema));
    res.json({ ok: true });
  });
  small.get('/forgotten', (req: Request, res: Response) => {
    res.json(validated(req, schema));
  });
  small.use(errorHandler);
  const id = 'A'.repeat(24);
  const post = (body: object, url = `/things/${id}`) => request(small).post(url).send(body);

  it('hands the cleaned values to the controller, not what was sent', async () => {
    seen.length = 0;
    const res = await post({ name: '  Rahim   Uddin ' }, `/things/${id}?page=2&limit=999&utm_source=mail`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(seen, [{ params: { id: id.toLowerCase() }, query: { page: 2, limit: 50 }, body: { name: 'Rahim Uddin' } }]);
  });

  it('answers 400 with every field and its first problem', async () => {
    const res = await post({ name: '', tags: ['ok', 5], address: {} });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body, {
      success: false,
      code: 'VALIDATION_ERROR',
      message: 'Full name is required',
      errors: { name: 'Full name is required', 'tags.1': 'Tags must be texts', 'address.city': 'City is required' },
    });
  });

  it('refuses fields nobody asked for, also nested ones', async () => {
    const res = await post({ name: 'Rahim', role: 'admin', address: { city: 'Dhaka', isAdmin: true } });
    assert.equal(res.status, 400);
    assert.deepEqual(Object.keys(res.body.errors).sort(), ['address.isAdmin', 'role']);
  });

  it('waits for async rules', async () => {
    assert.equal((await post({ name: 'Rahim', code: 'free' })).status, 200);
    assert.equal((await post({ name: 'Rahim', code: 'taken' })).body.errors.code, 'This code is taken');
  });

  it('checks the URL first, and answers a malformed id like a missing one when asked to', async () => {
    const res = await post({}, '/things/nope');
    assert.equal(res.status, 404);
    assert.deepEqual(res.body, { success: false, code: 'NOT_FOUND', message: 'Thing not found' });
  });

  it('names a bad query parameter', async () => {
    for (const page of ['0', '-1', '1.5', 'abc', '1&page=2']) {
      const res = await post({ name: 'Rahim' }, `/things/${id}?page=${page}`);
      assert.equal(res.status, 400, page);
      assert.equal(res.body.code, 'INVALID_QUERY');
      assert.deepEqual(Object.keys(res.body.errors), ['page']);
    }
    assert.equal((await post({ name: 'Rahim' }, `/things/${id}?page=&limit=`)).status, 200, 'empty counts as not sent');
  });

  it('copes with a body that is missing or not an object', async () => {
    assert.equal((await request(small).post(`/things/${id}`)).body.errors.name, 'Full name is required');
    const list = await post([1, 2]);
    assert.equal(list.status, 400);
    assert.deepEqual(list.body.errors, { body: 'The request could not be read' });
    const broken = await request(small).post(`/things/${id}`).set('Content-Type', 'application/json').send('{"name":');
    assert.equal(broken.status, 400);
    assert.equal(broken.body.code, 'BAD_REQUEST');
  });

  it('never repeats what was typed in an error', async () => {
    const secret = 'hunter2-secret';
    const body = z.strictObject({ password: common.newPassword('Password is required') });
    const result = body.safeParse({ password: secret, [`x${'y'.repeat(3)}`]: secret });
    assert.ok(!result.success);
    const { fieldErrors } = await import('../src/middleware/validateMiddleware.ts');
    assert.ok(!JSON.stringify(fieldErrors(result.error)).includes(secret));
  });

  it('a controller whose route has no check fails loudly, without telling the visitor why', async () => {
    const log = mock.method(console, 'error', () => {});
    const res = await request(small).get('/forgotten');
    log.mock.restore();
    assert.equal(res.status, 500);
    assert.ok(!/schema/.test(res.text));
  });
});

// ---------- Every route ----------

interface Endpoint {
  name: string;
  schema: ReturnType<typeof schemaOf>;
}

// Every router of the API, by the path it answers at (routes/index.ts, routes/v1/index.ts).
const { default: apiRouter } = await import('../src/routes/index.ts');
const { default: v1Router, V1_MOUNTS } = await import('../src/routes/v1/index.ts');
const { default: assetRouter } = await import('../src/routes/assetRoutes.ts');
const ROUTERS: [string, Router][] = [
  // Their own routes: the front door, the version and the health check.
  ['/api', apiRouter],
  ['/api/v1', v1Router],
  // Saved picture URLs, unversioned. The product photos router serves files; it only accepts the file names this
  // app makes (see uploadRoutes.ts).
  ['/api', assetRouter],
  ...V1_MOUNTS.map(([path, router]) => [`/api/v1${path}`, router] as [string, Router]),
];

const endpoints: Endpoint[] = [];
for (const [prefix, router] of ROUTERS) {
  for (const { route } of router.stack) {
    if (!route) continue;
    const handlers = route.stack as unknown as { method: string; handle: unknown }[];
    const paths = Array.isArray(route.path) ? route.path : [route.path];
    for (const path of paths as string[]) {
      for (const method of new Set(handlers.map((h) => h.method))) {
        const schema = handlers.filter((h) => h.method === method).map((h) => schemaOf(h.handle)).find(Boolean);
        endpoints.push({ name: `${method.toUpperCase()} ${prefix}${path === '/' ? '' : path}`, schema });
      }
    }
  }
}

// These read nothing from the URL, the query or the body. Sign-in routes use the refresh cookie, whose
// format is checked in utils/refreshCookie.ts.
const NO_INPUT = [
  'GET /api',
  'GET /api/health',
  'GET /api/v1',
  'GET /api/v1/version',
  'GET /api/v1/health',
  'GET /api/v1/seo/sitemap',
  'GET /api/v1/admin/commission',
  'GET /api/v1/legal-pages',
  'GET /api/v1/legal-pages/pending-acceptance',
  'GET /api/v1/business-info',
  'GET /api/v1/admin/legal-pages',
  'GET /api/v1/admin/business-info',
  'GET /api/v1/onboarding/status',
  'GET /api/v1/referrals/dashboard',
  'GET /api/v1/referrals/rewards',
  'GET /api/v1/admin/referrals/stats',
  'GET /api/v1/admin/referrals/settings',
  'GET /api/v1/notifications/preferences',
  // The shopping assistant's settings for the chat (docs/AI_TOOL_BASED_ANSWERS.md).
  'GET /api/v1/assistant/status',
  // Flagged chats (docs/FLAGGED_CHATS.md): who has access, the settings, and the check of the access log.
  'GET /api/v1/admin/flagged-chats/access',
  'GET /api/v1/admin/flagged-chats/admins',
  'GET /api/v1/admin/flagged-chats/settings',
  'POST /api/v1/admin/flagged-chats/audit-logs/verify',
  'GET /api/v1/notifications/push',
  // Sends a test to the signed-in account's own devices.
  'POST /api/v1/notifications/push/test',
  'POST /api/v1/auth/refresh',
  'POST /api/v1/auth/logout',
  'GET /api/v1/auth/me',
  'POST /api/v1/auth/logout-all',
  'GET /api/v1/auth/sessions',
  'POST /api/v1/auth/sessions/revoke-others',
  'GET /api/v1/auth/devices',
  'POST /api/v1/auth/devices/revoke-all',
  'GET /api/v1/users/profile',
  'GET /api/v1/users/profile/completion',
  'DELETE /api/v1/users/profile/photo',
  'POST /api/v1/users/profile/email/send-code',
  'GET /api/v1/users/addresses',
  'GET /api/v1/wishlist/ids',
  'GET /api/v1/wishlist/count',
  'DELETE /api/v1/wishlist/clear',
  'GET /api/v1/notifications/unread-count',
  'GET /api/v1/chat/unread-count',
  'GET /api/v1/notifications/stats',
  'PATCH /api/v1/notifications/mark-all-read',
  'DELETE /api/v1/notifications/clear-all',
  'GET /api/v1/search/recent',
  'DELETE /api/v1/search/recent/clear',
  'GET /api/v1/coupons/welcome-offer',
  'GET /api/v1/coupons/my-coupons',
  'GET /api/v1/admin/product-settings',
  'GET /api/v1/admin/promo-codes/analytics',
  'GET /api/v1/admin/email-logs/statistics',
  'GET /api/v1/admin/users/stats',
  'GET /api/v1/admin/consent/stats',
  'GET /api/v1/admin/categories',
  'GET /api/v1/admin/coupons/settings',
  'GET /api/v1/seller/overview',
  'GET /api/v1/seller/shop/stats',
  'GET /api/v1/seller/inventory-alerts/summary',
  'PATCH /api/v1/seller/inventory-alerts/read-all',
  'GET /api/v1/seller/orders/stats',
  'GET /api/v1/products/brands',
  'GET /api/v1/products/semantic-search/status',
  'GET /api/v1/admin/semantic-search',
  'POST /api/v1/admin/semantic-search/retry',
  'GET /api/v1/admin/assistant-evaluation/datasets',
  'GET /api/v1/categories',
  'GET /api/v1/categories/tree',
  'GET /api/v1/testimonials',
  'GET /api/v1/account/data-export/status',
  'GET /api/v1/account/data-export/history',
  'GET /api/v1/account/closure/dependencies',
  // The code goes to the account's own address.
  'POST /api/v1/account/closure/code',
  'GET /api/v1/account/closure/status',
  'GET /api/v1/admin/account-deletions/stats',
  'GET /api/v1/campaigns',
  'GET /api/v1/campaigns/active',
  'GET /api/v1/campaigns/upcoming',
  'GET /api/v1/cart',
  // Only a bearer secret, compared in the controller.
  'POST /api/v1/campaigns/schedule/run',
  // Database maintenance: overviews, lists and settings with nothing to choose; nothing to choose.
  'GET /api/v1/admin/database/overview',
  'GET /api/v1/admin/database/cleanup/tasks',
  'GET /api/v1/admin/database/cleanup/settings',
  'GET /api/v1/admin/database/collections',
  'GET /api/v1/admin/database/retention/preview',
  'GET /api/v1/admin/database/schedules',
  // Listing moderation: figures with nothing to choose.
  'GET /api/v1/admin/moderation/image-hash-stats',
  'GET /api/v1/admin/moderation/queue/stats',
  'GET /api/v1/seller/moderation/overview',
];
// They change something, but everything they need is in the URL.
const NO_BODY = [
  'DELETE',
  'PATCH /api/v1/users/addresses/:addressId/default',
  'POST /api/v1/auth/devices/:deviceId/',
  'POST /api/v1/stores/:slug/',
  'PATCH /api/v1/notifications/:id/',
  'PATCH /api/v1/seller/inventory-alerts/:id/read',
  // Marks read or closes the conversation in the URL.
  'PATCH /api/v1/chat/conversations/:id/',
  // Marks read the message in the URL; cancels it, or tries its failed deliveries again.
  'PATCH /api/v1/messages/:id/read',
  'POST /api/v1/admin/messages/:id/cancel',
  'POST /api/v1/admin/messages/:id/retry-failed',
  // Sends a failed email again: which one is in the URL.
  'POST /api/v1/admin/email-logs/:id/retry',
  // Starts a failed deletion again: which one is in the URL.
  'POST /api/v1/admin/account-deletions/:id/retry',
  // Unblocks the account in the URL.
  'PATCH /api/v1/admin/users/:id/unblock',
  // A photo: checked by services/imageStorage.ts.
  'PUT /api/v1/seller/shop/photos/:photo',
  // Turns the signed-in account's vote on the question in the URL on or off.
  'POST /api/v1/questions/:questionId/helpful',
  // A picture: checked by services/imageStorage.ts.
  'PUT /api/v1/admin/campaigns/:id/banner',
  // Verifies the backup in the URL again.
  'POST /api/v1/admin/database/backups/:id/verify',
  // Starts the guide in the URL over.
  'POST /api/v1/guide/progress/:guideType/reset',
  // Sends a code to the phone number of the order in the URL; confirms that order (docs/COD_RISK.md).
  'POST /api/v1/orders/:orderId/verification/send-code',
  'POST /api/v1/orders/:orderId/verification/confirm',
  // Stops the evaluation run in the URL.
  'POST /api/v1/admin/assistant-evaluation/run/:runId/cancel',
  // Counts the orders of the customer in the URL again.
  'POST /api/v1/admin/cod-risk/customers/:customerId/reconcile',
];

describe('every route', () => {
  it('belongs to a router this test knows', () => {
    // app.js mounts only the API router; it mounts the saved pictures and the versions; version 1 mounts V1_MOUNTS.
    const routers = (router: Router) => router.stack.filter((l) => l.name === 'router').length;
    assert.equal(routers((app as unknown as { router: Router }).router), 1, 'mount API routers in routes/index.ts or routes/v1/index.ts');
    assert.equal(routers(apiRouter), 2, 'a router was added to routes/index.ts: list it here');
    assert.equal(routers(v1Router), V1_MOUNTS.length, 'version 1 mounts only the routers in V1_MOUNTS');
  });

  it('checks its input with a schema, or has none', () => {
    const unchecked = endpoints.filter((e) => !e.schema).map((e) => e.name);
    assert.deepEqual(unchecked.sort(), [...NO_INPUT].sort());
  });

  it('checks its URL parameters and its body', () => {
    for (const { name, schema } of endpoints) {
      // Picked per request (products): covered by the requests below.
      if (!schema || typeof schema === 'function') continue;
      if (name.includes('/:')) assert.ok(schema.params, `${name} checks its URL parameters`);
      const bodyless = name.startsWith('GET') || NO_BODY.some((n) => name.startsWith(n));
      if (!bodyless) assert.ok(schema.body, `${name} checks its body`);
    }
  });

  it('no controller reads the raw request', async () => {
    const dir = new URL('../src/controllers/', import.meta.url);
    for (const file of await fs.readdir(dir)) {
      const code = (await fs.readFile(new URL(file, dir), 'utf8')).replace(/^\s*\/\/.*$/gm, '');
      assert.doesNotMatch(code, /\breq\.(body|query|params)\b/, file);
    }
  });
});

// ---------- Real requests ----------

const PASSWORD = 'Secret123';
const tokens = { customer: '', seller: '', admin: '' };
type Who = keyof typeof tokens;
const ids = { product: '', sellerProduct: '', category: '', order: '', address: '', seller: '', customer: '' };
const NOBODY = 'f'.repeat(24);

const call = (method: 'get' | 'post' | 'put' | 'patch' | 'delete', url: string, who?: Who) => {
  const req = request(app)[method](`/api/v1${url}`);
  return who ? req.set('Authorization', `Bearer ${tokens[who]}`) : req;
};

/** The reply is a refusal with the standard shape, naming exactly these fields. */
const refused = (res: request.Response, fields: string[], code = 'VALIDATION_ERROR') => {
  const text = JSON.stringify(res.body);
  assert.equal(res.status, 400, text);
  assert.equal(res.body.success, false);
  assert.equal(res.body.code, code, text);
  assert.deepEqual(Object.keys(res.body.errors).sort(), [...fields].sort(), text);
  for (const message of Object.values<string>(res.body.errors)) assert.doesNotMatch(message, /Invalid input|expected|received/, text);
  assert.ok(Object.values(res.body.errors).includes(res.body.message), text);
  assert.doesNotMatch(text, /stack|node_modules|ZodError/);
};

let mongo: MongoMemoryServer;

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  const base = { password: PASSWORD, phone: '01712345678', isEmailVerified: true };
  const address = { fullName: 'Rahim Uddin', phone: '01712345678', street: 'House 1, Road 2', city: 'Dhaka', state: 'Dhaka', postalCode: '1207', isDefault: true };
  const [customer, seller] = await Promise.all([
    User.create({ ...base, name: 'Rahim Uddin', email: 'customer@example.com', role: 'customer', addresses: [address] }),
    User.create({
      ...base,
      name: 'Karim Seller',
      email: 'seller@example.com',
      role: 'seller',
      seller: { shopName: 'Karim Gadgets', slug: 'karim-gadgets', businessType: 'individual', status: 'approved' },
    }),
    User.create({ ...base, name: 'Store Admin', email: 'admin@example.com', role: 'admin' }),
  ]);
  const category = await Category.create({ name: 'Phones', slug: 'phones' });
  const common = { brand: 'Generic', category: 'phones', categoryId: category._id, price: 500, stock: 20, image: 'https://example.com/p.jpg' };
  const [product, sellerProduct] = await Promise.all([
    Product.create({ ...common, title: 'Galaxy Phone' }),
    Product.create({ ...common, title: 'Shop Phone', seller: seller._id }),
  ]);
  Object.assign(ids, {
    customer: customer.id,
    seller: seller.id,
    address: String((customer.addresses as unknown as { _id: unknown }[])[0]._id),
    category: String(category._id),
    product: product.id,
    sellerProduct: sellerProduct.id,
  });
  for (const who of ['customer', 'seller', 'admin'] as const) {
    const res = await call('post', '/auth/login').send({ email: `${who}@example.com`, password: PASSWORD });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[who] = res.body.data.accessToken;
  }
});

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
  await fs.rm(uploadDir, { recursive: true, force: true });
});

describe('signing up and in', () => {
  const form = { name: 'New Shopper', email: 'new@example.com', password: PASSWORD, confirmPassword: PASSWORD, accountType: 'buyer' };
  const register = (changes: object) => call('post', '/auth/register').send({ ...form, ...changes });

  it('1. accepts a valid registration', async () => {
    const res = await register({ email: ' New@Example.com ' });
    assert.equal(res.status, 202, JSON.stringify(res.body));
    assert.equal(res.body.verification.email, 'new@example.com');
    const shop = await register({ email: 'shop@example.com', accountType: 'seller', phone: '017 1234-5679', shopName: 'New  Shop', businessType: 'company' });
    assert.equal(shop.status, 202, JSON.stringify(shop.body));
  });

  it('2. refuses an invalid email', async () => {
    for (const email of ['nope', 'a@b', 'a b@example.com', `${'x'.repeat(250)}@example.com`, { $ne: null }, ['a@example.com']]) {
      refused(await register({ email }), ['email']);
    }
  });

  it('3. names every empty required field', async () => {
    refused(await call('post', '/auth/register').send({}), ['name', 'email', 'password', 'confirmPassword', 'accountType']);
    refused(await register({ name: '   ', email: '' }), ['name', 'email']);
    // The same form for buyers and sellers: the shop is set up later.
    refused(await register({ accountType: 'seller', name: '' }), ['name']);
  });

  it('4. refuses a weak password and says what it lacks', async () => {
    const res = await register({ password: 'abc', confirmPassword: 'abc' });
    refused(res, ['password']);
    assert.equal(res.body.message, 'Password must contain at least 8 characters, an uppercase letter, a number');
    refused(await register({ confirmPassword: 'Secret124' }), ['confirmPassword']);
  });

  it('5. refuses an invalid OTP', async () => {
    const ticket = 'a'.repeat(43);
    for (const otp of ['', '123', 'abcdef', '1234567', 123456, null]) {
      refused(await call('post', '/auth/verify-otp').send({ email: 'new@example.com', ticket, otp }), ['otp']);
      refused(await call('post', '/auth/verify-reset-code').send({ email: 'new@example.com', code: otp }), ['code']);
    }
    const stale = await call('post', '/auth/resend-otp').send({ email: 'new@example.com', ticket: 'old' });
    assert.equal(stale.body.code, 'SESSION_INVALID');
  });

  it('12. refuses a role in the sign-up', async () => {
    refused(await register({ role: 'admin' }), ['role']);
    refused(await register({ accountType: 'admin' }), ['accountType']);
    assert.equal(await User.countDocuments({ role: 'admin' }), 1);
  });

  it('checks the other sign-in requests', async () => {
    refused(await call('post', '/auth/login').send({ email: 'customer@example.com' }), ['password']);
    refused(await call('post', '/auth/login').send({ email: 'customer@example.com', password: PASSWORD, remember: 'yes' }), ['remember']);
    refused(await call('post', '/auth/google').send({ credential: 5 }), ['credential']);
    refused(await call('post', '/auth/forgot-password').send({ email: 'nope' }), ['email']);
    const reset = { resetToken: 'a'.repeat(43), newPassword: 'weak', confirmPassword: 'other' };
    refused(await call('post', '/auth/reset-password').send(reset), ['newPassword', 'confirmPassword']);
    assert.equal((await call('post', '/auth/reset-password').send({ ...reset, resetToken: '' })).body.code, 'RESET_TOKEN_MISSING');
    assert.equal((await call('delete', '/auth/sessions/not-a-session', 'customer')).status, 404);
  });
});

describe('the account', () => {
  const profile = { name: 'Rahim Uddin', email: 'customer@example.com', phone: '01712345678' };
  const address = { fullName: 'Rahim Uddin', phone: '01712345678', street: 'House 1, Road 2', city: 'Dhaka', state: 'Dhaka', postalCode: '1207', country: 'Bangladesh', type: 'home', isDefault: false };

  it('12. refuses protected fields in the profile', async () => {
    const before = await User.findById(ids.customer).lean();
    for (const extra of [{ role: 'admin' }, { isEmailVerified: true }, { _id: NOBODY }, { password: 'Other1234' }, { seller: { status: 'approved' } }]) {
      refused(await call('put', '/users/profile', 'customer').send({ ...profile, ...extra }), Object.keys(extra));
    }
    const after = await User.findById(ids.customer).lean();
    assert.equal(after!.role, 'customer');
    assert.deepEqual(after!.updatedAt, before!.updatedAt, 'nothing was saved');
  });

  it('checks the profile, addresses and password', async () => {
    refused(await call('put', '/users/profile', 'customer').send({ ...profile, phone: '123', dateOfBirth: '2001-02-30' }), ['phone', 'dateOfBirth']);
    refused(await call('post', '/users/addresses', 'customer').send({ ...address, postalCode: '12', street: 'x' }), ['postalCode', 'street']);
    refused(await call('post', '/users/addresses', 'customer').send({ ...address, user: NOBODY }), ['user']);
    assert.equal((await call('put', '/users/addresses/nope', 'customer').send(address)).status, 404);
    refused(await call('put', '/users/change-password', 'customer').send({}), ['newPassword', 'confirmPassword']);
    refused(
      await call('put', '/users/change-password', 'customer').send({ newPassword: 'Secret124', confirmPassword: 'Secret124' }),
      ['currentPassword'],
    );
    refused(await call('post', '/users/profile/email/verify', 'customer').send({ code: '12' }), ['code']);
  });

  it('14. refuses a photo that is too large or not a photo', async () => {
    const upload = (body: Buffer, type = 'image/png') =>
      call('put', '/users/profile/photo', 'customer').set('Content-Type', type).send(body);
    const fake = await upload(Buffer.from('<script>alert(1)</script>'));
    assert.deepEqual([fake.status, fake.body.code], [400, 'UNSUPPORTED_IMAGE_TYPE']);
    const pdf = await upload(Buffer.from('%PDF-1.7'), 'application/pdf');
    assert.deepEqual([pdf.status, pdf.body.code], [400, 'INVALID_UPLOAD']);
    const large = await upload(Buffer.alloc(301 * 1024, 0xff));
    assert.equal(large.status, 413);
  });

  it('15. saves valid input', async () => {
    const saved = await call('put', '/users/profile', 'customer').send({ ...profile, name: ' Rahim  Uddin ', dateOfBirth: '2000-01-31' });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    assert.equal(saved.body.user.name, 'Rahim Uddin');
    const added = await call('post', '/users/addresses', 'customer').send({ ...address, country: '' });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    assert.equal(added.body.address.country, 'Bangladesh');
    const id = added.body.address.id;
    assert.equal((await call('patch', `/users/addresses/${id}/default`, 'customer')).status, 200);
    assert.equal((await call('delete', `/users/addresses/${id}`, 'customer')).status, 200);
    const abroad = await call('post', '/users/addresses', 'customer').send({ ...address, country: 'Canada', phone: '+14165550123', postalCode: 'm5v 2t6' });
    assert.equal(abroad.status, 201, JSON.stringify(abroad.body));
    assert.equal(abroad.body.address.postalCode, 'M5V 2T6');
  });
});

describe('products', () => {
  const PRODUCT = { title: 'Test Phone', brand: 'Generic', category: 'phones', price: 900, stock: 5, image: 'https://example.com/p.jpg' };
  const create = (changes: object, who: Who = 'seller') => call('post', '/products', who).send({ ...PRODUCT, ...changes });
  const update = (changes: object, who: Who = 'seller') => call('put', `/products/${ids.sellerProduct}`, who).send(changes);

  it('6. refuses an invalid price', async () => {
    for (const price of [0, -5, 10_000_001, 'cheap', '', null, { $gt: 0 }, 0.001]) refused(await create({ price }), ['price']);
    refused(await update({ price: -1 }), ['price']);
    refused(await create({ oldPrice: 800 }), ['oldPrice']);
    refused(await update({ oldPrice: 400 }), ['oldPrice']);
  });

  it('7. refuses negative stock', async () => {
    for (const stock of [-1, 1.5, 'many', 100_001]) refused(await create({ stock }), ['stock']);
    refused(await update({ stock: -1 }), ['stock']);
    assert.equal((await Product.findById(ids.sellerProduct))!.stock, 20);
  });

  it('8. refuses an invalid product ID', async () => {
    refused(await call('put', '/products/nope', 'seller').send({ stock: 1 }), ['id'], 'INVALID_PRODUCT_ID');
    refused(await call('delete', '/products/nope', 'admin'), ['id'], 'INVALID_PRODUCT_ID');
    refused(await call('get', '/admin/products/nope', 'admin'), ['id'], 'INVALID_PRODUCT_ID');
    assert.equal((await call('get', '/products/nope')).body.code, 'PRODUCT_NOT_FOUND');
    assert.equal((await call('get', '/seller/products/nope', 'seller')).status, 404);
  });

  it('9. refuses invalid pagination, sorting and filters', async () => {
    for (const [query, field] of [
      ['page=0', 'page'],
      ['page=-2', 'page'],
      ['limit=ten', 'limit'],
      ['limit=2.5', 'limit'],
      ['sort=secret', 'sort'],
      ['sortBy=__proto__', 'sortBy'],
      ['sortOrder=up', 'sortOrder'],
      ['minPrice=-1', 'minPrice'],
      ['minPrice=9&maxPrice=3', 'minPrice'],
      ['rating=6', 'rating'],
      ['inStock=maybe', 'inStock'],
      ['search=a&search=b', 'search'],
    ]) {
      refused(await call('get', `/products?${query}`), [field], 'INVALID_QUERY');
    }
    for (const url of ['/orders/my-orders?page=x', '/wishlist?limit=0']) {
      assert.equal((await call('get', url, 'customer')).body.code, 'INVALID_QUERY', url);
    }
    for (const url of ['/orders?status=lost', '/admin/sellers?page=0', '/admin/products?stock=some', '/admin/coupons?status=x', '/admin/dashboard/stats?range=1d', '/admin/dashboard/stats?from=now']) {
      assert.equal((await call('get', url, 'admin')).body.code, 'INVALID_QUERY', url);
    }
    assert.equal((await call('get', '/products?limit=5000')).body.limit, 100, 'too much is cut to the most allowed');
    assert.equal((await call('get', `/products?page=&search=&utm_source=x&ids=${ids.product},junk`)).body.total, 1);
  });

  it('12. and 13. refuses fields a seller may not set, and unknown ones', async () => {
    for (const extra of [{ isFeatured: true }, { status: 'draft' }, { costPrice: 1 }, { rating: 5 }, { sold: 99 }, { seller: NOBODY }, { isActive: true }, { imageLayout: [] }]) {
      refused(await update(extra), Object.keys(extra));
      refused(await create(extra), Object.keys(extra));
    }
    refused(await update({ rating: 5, reviews: 10 }, 'admin'), ['rating', 'reviews']);
  });

  it('updates only what was sent', async () => {
    const before = await Product.findByIdAndUpdate(ids.sellerProduct, { description: 'Long story', highlights: ['Fast'], oldPrice: 700 }, { returnDocument: 'after' });
    const res = await update({ stock: '12' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    const { title, price, oldPrice, description, highlights, stock } = (await Product.findById(ids.sellerProduct))!;
    assert.deepEqual(
      { title, price, oldPrice, description, highlights: [...highlights], stock },
      { title: before!.title, price: 500, oldPrice: 700, description: 'Long story', highlights: ['Fast'], stock: 12 },
    );
    assert.equal((await update({ oldPrice: null })).status, 200);
    assert.equal((await Product.findById(ids.sellerProduct))!.oldPrice, undefined);
  });

  it('14. refuses a bad upload', async () => {
    const send = (file: Buffer, name: string, type: string, data: string = JSON.stringify({ title: 'Photo phone' })) =>
      call('put', `/products/${ids.product}`, 'admin').field('data', data).attach('images', file, { filename: name, contentType: type });
    assert.equal((await send(Buffer.from('MZ'), 'virus.exe', 'application/x-msdownload')).status, 415);
    // Says it is a PNG, but its bytes aren't.
    const fake = await send(Buffer.from('not a picture at all'), 'photo.png', 'image/png');
    assert.equal(fake.body.code, 'UNSUPPORTED_IMAGE_TYPE', JSON.stringify(fake.body));
    const large = await send(Buffer.alloc(6 * 1024 * 1024), 'big.png', 'image/png');
    assert.deepEqual([large.status, large.body.code], [413, 'IMAGE_TOO_LARGE']);
    refused(await call('put', `/products/${ids.product}`, 'admin').field('data', '{oops'), ['data']);
    assert.equal((await Product.findById(ids.product))!.title, 'Galaxy Phone');
  });

  it('15. accepts valid products from sellers and admins', async () => {
    await Brand.create({ name: 'Generic', nameKey: 'generic', slug: 'generic' }); // sellers choose from the brand list
    const mine = await create({ title: ' Seller  Phone ', tags: 'New, new ,5G', description: 'Nice' });
    assert.equal(mine.status, 201, JSON.stringify(mine.body));
    assert.equal(mine.body.product.title, 'Seller Phone');
    assert.deepEqual(mine.body.product.tags, ['new', '5g']);
    const { price: _price, ...rest } = PRODUCT;
    const store = await call('post', '/products', 'admin').send({ ...rest, regularPrice: 1000, discountPrice: 800, isFeatured: true });
    assert.equal(store.status, 201, JSON.stringify(store.body));
    assert.deepEqual([store.body.product.price, store.body.product.oldPrice, store.body.product.isFeatured], [800, 1000, true]);
  });
});

describe('categories', () => {
  it('checks the fields, ids and the move target', async () => {
    const create = (data: object) => call('post', '/categories', 'admin').send(data);
    refused(await create({}), ['name']);
    refused(await create({ name: 'Laptops', slug: 'Not OK!', displayOrder: -1, isActive: 'yes', level: 3 }), ['slug', 'displayOrder', 'isActive', 'level']);
    refused(await call('put', '/categories/nope', 'admin').send({ name: 'X1' }), ['id'], 'INVALID_CATEGORY_ID');
    refused(await call('get', '/categories/nope/products'), ['id'], 'INVALID_CATEGORY_ID');
    refused(await call('patch', `/categories/${ids.category}/status`, 'admin').send({ isActive: 'no' }), ['isActive']);
    refused(await call('delete', `/categories/${ids.category}?moveProductsTo=nope`, 'admin'), ['moveProductsTo'], 'INVALID_TARGET');
    const made = await create({ name: 'Laptops', displayOrder: 4 });
    assert.equal(made.status, 201, JSON.stringify(made.body));
    assert.equal(made.body.category.displayOrder, 4);
    const renamed = await call('put', `/categories/${made.body.category.id}`, 'admin').send({ name: 'Notebooks' });
    assert.deepEqual([renamed.body.category.name, renamed.body.category.displayOrder, renamed.body.category.slug], ['Notebooks', 4, 'laptops']);
  });
});

describe('orders, coupons and the wishlist', () => {
  const order = (changes: object = {}) =>
    call('post', '/orders', 'customer').send({ items: [{ productId: ids.product, quantity: 1 }], addressId: ids.address, paymentMethod: 'cod', ...changes });

  it('10. refuses an invalid quantity', async () => {
    for (const quantity of [0, -1, 1.5, 'two', null]) {
      refused(await order({ items: [{ productId: ids.product, quantity }] }), ['items.0.quantity']);
    }
    refused(await order({ items: [{ productId: ids.product, quantity: 11 }] }), ['items']);
    // Split over two lines it is still eleven.
    refused(await order({ items: [{ productId: ids.product, quantity: 6 }, { productId: ids.product, quantity: 5 }] }), ['items']);
    refused(await order({ items: [] }), ['items']);
    refused(await order({ items: [{ productId: 'nope', quantity: 1 }] }), ['items.0.productId']);
    assert.equal(await Order.countDocuments(), 0);
    assert.equal((await Product.findById(ids.product))!.stock, 20);
  });

  it('11. refuses an invalid coupon code', async () => {
    refused(await order({ couponCode: 'no!' }), ['couponCode']);
    const check = await call('post', '/coupons/validate', 'customer').send({ code: '<script>', items: [{ productId: ids.product, quantity: 1 }] });
    assert.deepEqual([check.status, check.body.code], [404, 'COUPON_INVALID']);
    refused(await call('put', '/admin/coupons/settings', 'admin').send({ enabled: true, discountPercent: 200, maxDiscount: 1, minPurchase: 0, validityDays: 3 }), ['discountPercent']);
  });

  it('13. refuses prices, totals and a payment status from the browser', async () => {
    refused(await order({ total: 1, paymentStatus: 'paid', user: NOBODY }), ['total', 'paymentStatus', 'user']);
    refused(await order({ items: [{ productId: ids.product, quantity: 1, price: 1 }] }), ['items.0.price']);
    refused(await order({ paymentMethod: 'free' }), ['paymentMethod']);
  });

  it('15. places a valid order at the server’s price, and moves it along', async () => {
    const res = await order({ requestId: crypto.randomUUID() });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.equal(res.body.order.itemsTotal, 500);
    ids.order = res.body.order.id;
    assert.equal((await call('get', `/orders/${ids.order}`, 'customer')).status, 200);
    assert.equal((await call('get', '/orders/nope', 'customer')).status, 404);
    const status = (body: object) => call('patch', `/orders/${ids.order}/status`, 'admin').send(body);
    refused(await status({ status: 'lost' }), ['status']);
    refused(await status({ status: 'shipped', shipment: { trackingUrl: 'javascript:alert(1)' } }), ['shipment.trackingUrl']);
    refused(await status({ status: 'shipped', paidAt: 'now' }), ['paidAt']);
    const shipped = await status({ status: 'Shipped', shipment: { courier: ' Pathao ', trackingNumber: '' } });
    assert.equal(shipped.status, 200, JSON.stringify(shipped.body));
    assert.deepEqual(shipped.body.order.shipment, { courier: 'Pathao' });
  });

  it('checks the wishlist', async () => {
    refused(await call('post', '/wishlist/add', 'customer').send({}), ['productId'], 'INVALID_PRODUCT_ID');
    refused(await call('post', '/wishlist/merge', 'customer').send({ productIds: 'x' }), ['productIds']);
    const merged = await call('post', '/wishlist/merge', 'customer').send({ productIds: ['junk', 5, ids.product] });
    assert.deepEqual(merged.body.productIds, [ids.product]);
  });
});

describe('shops and home page content', () => {
  it('12. a seller can’t approve their own shop', async () => {
    const shop = { shopName: 'Karim Gadgets', businessType: 'individual', description: '' };
    refused(await call('put', '/seller/shop', 'seller').send({ ...shop, status: 'approved', slug: 'x' }), ['status', 'slug']);
    assert.equal((await call('put', '/seller/shop', 'seller').send(shop)).status, 200);
    assert.equal((await call('patch', `/admin/sellers/${ids.seller}/status`, 'seller').send({ status: 'approved' })).status, 403);
  });

  it('checks the admin’s review', async () => {
    const review = (body: object) => call('patch', `/admin/sellers/${ids.seller}/status`, 'admin').send(body);
    refused(await review({ status: 'maybe' }), ['status']);
    refused(await review({ status: 'rejected', reason: 'no' }), ['reason']);
    assert.equal((await review({ status: 'approved' })).status, 200);
  });

  it('checks banners, testimonials and the newsletter', async () => {
    refused(await call('post', '/banners', 'admin').send({ placement: 'top', title: '', image: 'javascript:alert(1)' }), ['placement', 'title', 'image']);
    refused(await call('post', '/testimonials', 'admin').send({ name: 'Rahim', text: 'Great shop', rating: 9, _id: NOBODY }), ['rating', '_id']);
    refused(await call('post', '/newsletter').send({ email: 'nope' }), ['email']);
    refused(await call('get', '/banners?placement=top'), ['placement'], 'INVALID_QUERY');
    const banner = await call('post', '/banners', 'admin').send({ placement: 'hero', title: 'Big\nSale', image: 'https://example.com/b.jpg' });
    assert.equal(banner.status, 201, JSON.stringify(banner.body));
    assert.equal((await Banner.findOne({ placement: 'hero' }))!.title, 'Big\nSale');
    assert.equal((await call('post', '/newsletter').send({ email: ' Me@Example.com ' })).status, 201);
    assert.ok(await Subscriber.exists({ email: 'me@example.com' }));
  });
});

describe('permissions come before validation', () => {
  it('lets only admins add banners and testimonials', async () => {
    const forms = { '/banners': { placement: 'hero', title: 'Sale', image: 'https://example.com/b.jpg' }, '/testimonials': { name: 'Rahim', text: 'Great shop' } };
    for (const [url, form] of Object.entries(forms)) {
      assert.equal((await call('post', url).send(form)).status, 401, url);
      for (const who of ['customer', 'seller'] as const) assert.equal((await call('post', url, who).send(form)).status, 403, `${who} ${url}`);
      assert.equal((await call('post', url, 'admin').send(form)).status, 201, url);
    }
  });

  it('says who you are not, rather than what is wrong with the form', async () => {
    assert.equal((await call('post', '/products').send({})).status, 401);
    assert.equal((await call('post', '/products', 'customer').send({})).status, 403);
    assert.equal((await call('post', '/categories', 'seller').send({})).status, 403);
    assert.equal((await call('get', '/orders?page=x', 'customer')).status, 403);
    assert.equal((await call('put', '/admin/coupons/settings', 'customer').send({})).status, 403);
  });
});
