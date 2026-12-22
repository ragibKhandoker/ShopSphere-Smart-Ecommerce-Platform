// The "How It Works" guides (docs/HOW_IT_WORKS.md): saving and restoring progress, starting over, what the
// account's own data confirms, and who may do what.
//
//   npm test
//
// In-memory MongoDB.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { GuideProgress } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: '100000',
  RATE_LIMIT_MAX_REQUESTS: '100000',
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: UserGuideProgress } = await import('../src/models/UserGuideProgress.ts');
const { GUIDES } = await import('../src/config/guideConfig.ts');
const { collectAccountData } = await import('../src/services/accountData.ts');

const PASSWORD = 'Secret123';
interface Session {
  id: string;
  token: string;
}
const signInAgain = async (email: string) => (await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD })).body.data.accessToken as string;
const account = async (email: string, extra: object = {}): Promise<Session> => {
  const user = await User.create({ name: 'Rahim Ahmed', email, password: PASSWORD, isEmailVerified: true, ...extra });
  return { id: user.id, token: await signInAgain(email) };
};

let buyer: Session;
let seller: Session;
let admin: Session;

const call = (method: 'get' | 'patch' | 'post', path: string, who: Session | null, body?: object) => {
  const req = request(app)[method](`/api/v1/guide/progress/${path}`);
  if (who) req.set('Authorization', `Bearer ${who.token}`);
  return body ? req.send(body) : req;
};
const progressOf = async (res: request.Test): Promise<GuideProgress> => {
  const { status, body } = await res;
  assert.equal(status, 200, JSON.stringify(body));
  return body.progress;
};
const read = (guide = 'customer', who = buyer) => progressOf(call('get', guide, who));
const save = (body: object, guide = 'customer', who = buyer) => progressOf(call('patch', guide, who, body));
const reset = (guide = 'customer', who = buyer) => progressOf(call('post', `${guide}/reset`, who));

/** Straight into the collection: these tests are about what the guide makes of it. */
const put = (collection: string, doc: object) => mongoose.connection.collection(collection).insertOne(collection === 'orders' ? { orderNumber: crypto.randomUUID(), ...doc } : { ...doc });
const oid = (s: Session) => new mongoose.Types.ObjectId(s.id);

let mongod: MongoMemoryServer;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([User.init(), UserGuideProgress.init()]);
  buyer = await account('buyer@example.com');
  seller = await account('seller@example.com', { role: 'seller', seller: { shopName: 'Gadget House', slug: 'gadget-house', status: 'approved' } });
  admin = await account('admin@example.com', { role: 'admin' });
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await Promise.all(['userguideprogresses', 'orders', 'wishlists', 'carts', 'reviews', 'products'].map((c) => mongoose.connection.collection(c).deleteMany({})));
});

describe('guide progress', () => {
  it('starts empty, and reading it saves nothing', async () => {
    assert.deepEqual(await read(), {
      guideType: 'customer',
      currentStep: 1,
      completedSteps: [],
      completionPercentage: 0,
      isCompleted: false,
      completedAt: null,
      tickedTasks: [],
      confirmedTasks: ['create-account'],
      updatedAt: null,
    });
    assert.equal(await UserGuideProgress.countDocuments(), 0);
  });

  it('adds steps, never twice, in the order of the guide, and works out the percentage', async () => {
    await save({ currentStep: 3, completedSteps: ['discover', 'account', 'discover'] });
    const p = await save({ completedSteps: ['account', 'wishlist'] });
    assert.deepEqual([p.completedSteps, p.completionPercentage, p.currentStep, p.isCompleted], [['account', 'discover', 'wishlist'], 38, 3, false]);
    const { currentStep, completedSteps, completionPercentage } = await read();
    assert.deepEqual([currentStep, completedSteps.length, completionPercentage], [3, 3, 38]);
  });

  for (const guide of ['customer', 'seller'] as const) {
    it(`completes the ${guide} guide once every step is done, and remembers when`, async () => {
      const steps = GUIDES[guide].steps;
      const almost = await save({ completedSteps: steps.slice(0, -1) }, guide);
      assert.deepEqual([almost.completionPercentage, almost.isCompleted, almost.completedAt], [88, false, null]);
      const done = await save({ completedSteps: [steps.at(-1)] }, guide);
      assert.deepEqual([done.completionPercentage, done.isCompleted], [100, true]);
      assert.ok(done.completedAt);
      assert.equal((await save({ currentStep: 2 }, guide)).completedAt, done.completedAt);
    });
  }

  it('keeps the two guides, and the accounts, apart', async () => {
    await save({ completedSteps: ['account'] }, 'customer');
    await save({ completedSteps: ['account', 'profile'] }, 'seller');
    await save({ completedSteps: ['cart'] }, 'customer', seller);
    assert.deepEqual((await read('customer')).completedSteps, ['account']);
    assert.deepEqual((await read('seller')).completedSteps, ['account', 'profile']);
    assert.deepEqual((await read('customer', seller)).completedSteps, ['cart']);
  });

  it('is still there after signing out and in again', async () => {
    await save({ currentStep: 5, completedSteps: ['account'], tasks: { 'explore-products': true } });
    const p = await read('customer', { ...buyer, token: await signInAgain('buyer@example.com') });
    assert.deepEqual([p.currentStep, p.completedSteps, p.tickedTasks], [5, ['account'], ['explore-products']]);
  });

  it('loses nothing when many changes arrive at once, also the very first ones', async () => {
    await Promise.all(GUIDES.customer.steps.map((s, i) => save({ completedSteps: [s], tasks: { [GUIDES.customer.tasks[i]]: true } })));
    const p = await read();
    assert.deepEqual([p.completedSteps, p.isCompleted, p.tickedTasks.length], [[...GUIDES.customer.steps], true, 8]);
    assert.equal(await UserGuideProgress.countDocuments(), 1);
  });

  it('ticks and unticks the checklist', async () => {
    assert.deepEqual((await save({ tasks: { 'track-order': true, 'explore-products': true } })).tickedTasks, ['explore-products', 'track-order']);
    const p = await save({ tasks: { 'track-order': false } });
    assert.deepEqual([p.tickedTasks, p.completedSteps], [['explore-products'], []]);
  });

  it('starts over with a reset, only for this guide', async () => {
    await save({ completedSteps: [...GUIDES.customer.steps], tasks: { 'track-order': true } });
    await save({ completedSteps: ['account'] }, 'seller');
    const p = await reset();
    assert.deepEqual([p.completedSteps, p.currentStep, p.completionPercentage, p.isCompleted, p.tickedTasks, p.updatedAt], [[], 1, 0, false, [], null]);
    assert.equal((await read('seller')).completedSteps.length, 1);
    await reset(); // Nothing there any more: fine.
  });
});

describe('what the account’s data confirms', () => {
  it('customer: only what really happened', async () => {
    const confirmed = async () => (await read()).confirmedTasks;
    await put('wishlists', { userId: oid(buyer), items: [] });
    assert.deepEqual(await confirmed(), ['create-account']);
    await mongoose.connection.collection('wishlists').updateOne({}, { $set: { items: [{ productId: oid(buyer) }] } });
    await put('carts', { userId: oid(buyer), items: [{ productId: oid(buyer), quantity: 1 }] });
    // Somebody else's order.
    await put('orders', { user: oid(seller), paymentStatus: 'paid' });
    assert.deepEqual(await confirmed(), ['create-account', 'save-to-wishlist', 'add-to-cart']);
    await put('orders', { user: oid(buyer), paymentStatus: 'pending' });
    assert.deepEqual(await confirmed(), ['create-account', 'save-to-wishlist', 'add-to-cart', 'place-order']);
    await mongoose.connection.collection('orders').updateMany({}, { $set: { paymentStatus: 'paid' } });
    await put('reviews', { user: oid(buyer), product: oid(buyer) });
    assert.deepEqual(await confirmed(), ['create-account', 'save-to-wishlist', 'add-to-cart', 'place-order', 'complete-payment', 'write-review']);
  });

  it('seller: the shop’s own products and parts of orders', async () => {
    const confirmed = async (who = seller) => (await read('seller', who)).confirmedTasks;
    assert.deepEqual(await confirmed(), ['create-seller-account']);
    assert.deepEqual(await confirmed(buyer), []);
    await put('products', { seller: oid(seller), stock: 0 });
    assert.deepEqual(await confirmed(), ['create-seller-account', 'add-product']);
    await put('products', { seller: oid(seller), stock: 3 });
    // Delivered, but by another shop: this seller's part has only arrived.
    await put('orders', { user: oid(buyer), fulfillments: [{ seller: oid(buyer), status: 'delivered' }, { seller: oid(seller), status: 'pending' }] });
    assert.deepEqual(await confirmed(), ['create-seller-account', 'add-product', 'set-stock', 'first-order']);
    await mongoose.connection.collection('orders').updateOne({}, { $set: { 'fulfillments.1.status': 'delivered' } });
    assert.deepEqual((await confirmed()).slice(-2), ['process-order', 'complete-delivery']);
    await User.collection.updateOne({ _id: oid(seller) }, { $set: { 'seller.logo': { secure_url: 'x' }, 'seller.description': 'Phones', 'seller.contactPhone': '017' } });
    assert.ok((await confirmed()).includes('complete-profile'));
  });

  it('can’t be changed by ticking, and a tick never counts as confirmed', async () => {
    const p = await save({ tasks: { 'place-order': true, 'create-account': false } });
    assert.deepEqual([p.tickedTasks, p.confirmedTasks], [['place-order'], ['create-account']]);
  });
});

describe('who and what is accepted', () => {
  it('needs an account', async () => {
    for (const res of [await call('get', 'customer', null), await call('patch', 'customer', null, { currentStep: 2 }), await call('post', 'customer/reset', null)]) assert.equal(res.status, 401);
  });

  it('every role can read and follow both guides', async () => {
    for (const who of [buyer, seller, admin]) for (const guide of ['customer', 'seller']) assert.equal((await save({ currentStep: 2 }, guide, who)).currentStep, 2);
  });

  it('refuses unknown guides, steps and tasks, and other people’s progress', async () => {
    const refused = async (guide: string, body: object, status = 400) => {
      const res = await call('patch', guide, buyer, body);
      assert.equal(res.status, status, `${guide} ${JSON.stringify(body)}: ${JSON.stringify(res.body)}`);
      assert.equal(res.body.success, false);
    };
    for (const guide of ['admin', '$ne', 'Customer']) {
      await refused(guide, { currentStep: 1 }, 404);
      assert.equal((await call('get', guide, buyer)).status, 404);
      assert.equal((await call('post', `${guide}/reset`, buyer)).status, 404);
    }
    for (const currentStep of [0, 9, 1.5, '2', null]) await refused('customer', { currentStep });
    for (const completedSteps of [['profile'], ['nope'], [1], 'account', Array(60).fill('account')]) await refused('customer', { completedSteps });
    for (const tasks of [{ 'add-product': true }, { 'track-order': 'yes' }, { nope: true }, []]) await refused('customer', { tasks });
    await refused('customer', {});
    for (const extra of [{ userId: seller.id }, { completionPercentage: 100 }, { isCompleted: true }, { confirmedTasks: ['place-order'] }]) await refused('customer', { currentStep: 2, ...extra });
    assert.equal(await UserGuideProgress.countDocuments(), 0);
  });
});

it('is part of the data download', async () => {
  await save({ completedSteps: ['account'], tasks: { 'track-order': true } });
  const data = await collectAccountData(buyer.id, 'json');
  assert.deepEqual(data!.privacy.guides, [{ guide: 'customer', completedSteps: ['account'], tickedTasks: ['track-order'], completedAt: null }]);
});
