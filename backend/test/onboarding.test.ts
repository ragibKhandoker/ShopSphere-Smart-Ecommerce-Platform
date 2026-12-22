// The first steps of a new account (docs/ONBOARDING.md): the welcome of customers and sellers, the tour, the setup
// checklist, what is kept, and who may do what.
//
//   npm test
//
// In-memory MongoDB, and a stand-in for the mail server.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import type { OnboardingStatus } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  LOGIN_RATE_LIMIT: '100000',
  REGISTER_RATE_LIMIT: '100000',
  RATE_LIMIT_MAX_REQUESTS: '100000',
  CLIENT_URL: 'https://shop.example',
});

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
const { default: Notification } = await import('../src/models/Notification.ts');
const { default: NotificationPreference } = await import('../src/models/NotificationPreference.ts');
const { default: UserOnboarding } = await import('../src/models/UserOnboarding.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { processEmailQueue } = await import('../src/services/emailService.ts');
const { collectAccountData } = await import('../src/services/accountData.ts');
const { profileSetup } = await import('../src/services/profileCompletion.ts');
const { setupProgress } = await import('../src/services/setupProgress.ts');
const { STORE_TASKS } = await import('../src/services/storeSetup.ts');
const { resumeWelcomes, welcomeNewMember } = await import('../src/services/welcome.ts');

// ---------- Helpers ----------

const PASSWORD = 'Secret123';
const ADDRESS = { fullName: 'Rahim Ahmed', phone: '01712345678', street: 'House 12, Road 5', city: 'Dhaka', state: 'Dhaka', postalCode: '1212', country: 'Bangladesh' };
const SHOP = { shopName: 'Rahim Electronics', businessType: 'individual' };

interface Session {
  id: string;
  token: string;
}
const signIn = async (email: string): Promise<string> => (await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD })).body.data.accessToken;
/** Made directly in the database: an account from before the onboarding. */
const oldAccount = async (email: string, extra: object = {}): Promise<Session> => {
  const user = await User.create({ name: 'Rahim Ahmed', email, password: PASSWORD, isEmailVerified: true, ...extra });
  return { id: user.id, token: await signIn(email) };
};
const signUp = async (email: string, extra: Record<string, unknown> = {}): Promise<Session> => {
  const form = { accountType: 'customer', name: 'Karim Uddin', email, password: PASSWORD, confirmPassword: PASSWORD, phone: '01712345678', ...extra };
  const started = await request(app).post('/api/v1/auth/register').send(form);
  assert.equal(started.status, 202, JSON.stringify(started.body));
  const otp = /\b(\d{6})\b/.exec(outbox.filter((m) => m.to === email).at(-1)!.subject)![1];
  const res = await request(app).post('/api/v1/auth/verify-otp').send({ email, ticket: started.body.verification.ticket, otp });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return { id: res.body.data.user.id, token: res.body.data.accessToken };
};
const newSeller = (email = 'seller@example.com') => signUp(email, { accountType: 'seller', ...SHOP });

const call = (method: 'get' | 'patch' | 'post' | 'put', path: string, who?: Session, body?: object) => {
  const req = request(app)[method](`/api/v1${path}`);
  if (who) req.set('Authorization', `Bearer ${who.token}`);
  return body ? req.send(body) : req;
};
const onboarding = async (res: request.Test): Promise<OnboardingStatus> => {
  const { status, body } = await res;
  assert.equal(status, 200, JSON.stringify(body));
  return body.onboarding;
};
const statusOf = (who: Session) => onboarding(call('get', '/onboarding/status', who));
const tour = (who: Session, body: object) => onboarding(call('patch', '/onboarding/tour', who, body));
const restart = (who: Session) => onboarding(call('post', '/onboarding/tour/restart', who));
const review = async (seller: Session, status: 'approved' | 'rejected') => {
  const res = await call('patch', `/admin/sellers/${seller.id}/status`, admin, { status, reason: status === 'rejected' ? 'Please add papers' : '' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
};
const noticesOf = async (who: Session, type = 'welcome') =>
  (await call('get', '/notifications', who)).body.notifications.filter((n: { type: string }) => n.type === type) as { title: string; message: string; link: string; isRead: boolean }[];
const welcomeMails = async (to: string) => {
  await processEmailQueue();
  return outbox.filter((m) => m.to === to && /^Welcome/.test(m.subject));
};
const done = (s: OnboardingStatus) => s.setup.tasks.filter((t) => t.complete).map((t) => t.key);

let admin: Session;
let mongod: MongoMemoryServer;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([User, Notification, UserOnboarding, EmailJob].map((m) => (m as mongoose.Model<unknown>).init()));
});
after(async () => {
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await Promise.all([User, Notification, NotificationPreference, UserOnboarding, EmailJob].map((m) => (m as mongoose.Model<unknown>).deleteMany({})));
  await Promise.all(['products', 'pendingregistrations'].map((c) => mongoose.connection.collection(c).deleteMany({})));
  outbox.length = 0;
  mailFails = false;
  admin = await oldAccount('admin@example.com', { role: 'admin' });
});

// ---------- Tests ----------

describe('a new customer', () => {
  it('gets one unread welcome that starts the tour, an email, and the welcome dialog', async () => {
    const who = await signUp('new@example.com');
    const [notice, ...others] = await noticesOf(who);
    assert.equal(others.length, 0);
    assert.equal(notice.title, 'Welcome to ShopSphere! 🎉');
    assert.match(notice.message, /^Welcome aboard! We’re excited to have you here\./);
    assert.deepEqual([notice.link, notice.isRead], ['/account?tour=start', false]);

    const mails = await welcomeMails('new@example.com');
    assert.equal(mails.length, 1);
    assert.ok(mails[0].html.includes('https://shop.example/account?tour=start'));
    assert.ok(mails[0].text.includes('https://shop.example/account?tour=start'));

    const status = await statusOf(who);
    assert.deepEqual([status.role, status.showWelcome, status.showWidget], ['customer', true, true]);
    assert.deepEqual(status.tour, { started: false, completed: false, skipped: false, currentStep: 1, totalSteps: 8 });
  });

  it('isn’t welcomed again by signing in, by a retry, or after closing the dialog', async () => {
    const who = await signUp('new@example.com');
    const user = await User.findById(who.id);
    await Promise.all([welcomeNewMember(user!), welcomeNewMember(user!), welcomeNewMember(user!)]);
    assert.equal((await onboarding(call('patch', '/onboarding/welcome', who))).showWelcome, false);

    const later = { ...who, token: await signIn('new@example.com') };
    assert.equal((await statusOf(later)).showWelcome, false);
    assert.equal((await noticesOf(later)).length, 1);
    assert.equal((await welcomeMails('new@example.com')).length, 1);
    assert.equal(await UserOnboarding.countDocuments({ userId: who.id }), 1);
  });

  it('can register while the mail server is down', async () => {
    mailFails = true;
    const who = await signUp('new@example.com');
    assert.equal((await welcomeMails('new@example.com')).length, 0);
    assert.equal((await statusOf(who)).showWelcome, true);
    assert.equal((await noticesOf(who)).length, 1);
  });
});

describe('a new seller', () => {
  it('is only told that the application is in, until the shop is approved', async () => {
    const who = await newSeller();
    const [notice] = await noticesOf(who);
    assert.equal(notice.title, 'Your seller application is in');
    assert.match(notice.message, /add products once the shop is approved/);
    assert.equal(notice.link, '/seller');
    const [mail] = await welcomeMails('seller@example.com');
    assert.match(mail.text, /add products as soon as the shop is approved/);

    const status = await statusOf(who);
    assert.deepEqual([status.role, status.showWelcome, status.showWidget], ['seller', false, true]);
  });

  it('is welcomed once when the shop is approved', async () => {
    const who = await newSeller();
    await welcomeMails('seller@example.com');
    outbox.length = 0;
    await review(who, 'approved');

    const welcome = (await noticesOf(who)).filter((n) => n.title === 'Welcome to ShopSphere Seller Community! 🎉');
    assert.equal(welcome.length, 1);
    assert.equal(welcome[0].link, '/seller?tour=start');
    const [mail, ...more] = await welcomeMails('seller@example.com');
    assert.equal(more.length, 0);
    assert.equal(mail.subject, 'Welcome to ShopSphere Seller Community! 🎉');
    assert.ok(mail.html.includes('https://shop.example/seller?tour=start'));
    assert.equal((await statusOf(who)).showWelcome, true);

    // Rejected and approved again is no new welcome.
    await review(who, 'rejected');
    assert.equal((await statusOf(who)).showWelcome, false);
    await review(who, 'approved');
    assert.equal((await noticesOf(who)).length, 2);
    assert.equal((await welcomeMails('seller@example.com')).length, 1);
  });

  it('who took the tour while waiting still gets the welcome dialog with the approval', async () => {
    const who = await newSeller();
    await tour(who, { tourCompleted: true });
    await call('patch', '/onboarding/welcome', who);
    await review(who, 'approved');
    assert.equal((await statusOf(who)).showWelcome, true);
    assert.equal((await onboarding(call('patch', '/onboarding/welcome', who))).showWelcome, false);
  });

  it('whose welcome was interrupted gets it later, once', async () => {
    const who = await newSeller();
    await User.updateOne({ _id: who.id }, { $set: { 'seller.status': 'approved' } });
    await UserOnboarding.collection.updateOne({ userId: new mongoose.Types.ObjectId(who.id) }, { $set: { sellerWelcomePending: true, updatedAt: new Date(Date.now() - 5 * 60_000) } });
    await resumeWelcomes();
    await resumeWelcomes();
    assert.equal((await noticesOf(who)).length, 2);
    assert.equal(await UserOnboarding.countDocuments({ sellerWelcomePending: true }), 0);
  });
});

describe('notification settings', () => {
  it('decide about the seller welcome, on the site and by email; the shop’s approval is always told', async () => {
    const who = await newSeller();
    await welcomeMails('seller@example.com');
    outbox.length = 0;
    const saved = await call('patch', '/notifications/preferences', who, { accountUpdates: { inApp: false, email: false } });
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    await review(who, 'approved');
    assert.equal((await noticesOf(who)).length, 1, 'only the one from before');
    assert.equal((await welcomeMails('seller@example.com')).length, 0);
    assert.equal((await noticesOf(who, 'shop_approved')).length, 1);
    // The dialog is not a notification.
    assert.equal((await statusOf(who)).showWelcome, true);
  });
});

describe('accounts from before the onboarding', () => {
  it('aren’t welcomed, but can take the tour', async () => {
    const buyer = await oldAccount('old@example.com');
    const seller = await oldAccount('oldseller@example.com', { role: 'seller', seller: { ...SHOP, slug: 'rahim-electronics', status: 'pending' } });
    await review(seller, 'approved');
    for (const who of [buyer, seller]) {
      const status = await statusOf(who);
      assert.deepEqual([status.showWelcome, status.showWidget, status.startedAt], [false, false, null]);
      assert.equal((await noticesOf(who)).length, 0);
    }
    assert.equal(await UserOnboarding.countDocuments(), 0, 'reading saves nothing');

    const started = await tour(buyer, { currentStep: 2 });
    assert.deepEqual([started.showWelcome, started.tour.started, started.tour.currentStep], [false, true, 2]);
  });
});

describe('the tour', () => {
  it('is kept after signing out, resumed, skipped, completed and started over', async () => {
    const who = await signUp('new@example.com');
    let s = await tour(who, { role: 'customer', currentStep: 4, tourCompleted: false, skippedTour: false });
    assert.deepEqual(s.tour, { started: true, completed: false, skipped: false, currentStep: 4, totalSteps: 8 });
    assert.equal(s.showWelcome, false, 'starting it answers the dialog');

    const later = { ...who, token: await signIn('new@example.com') };
    assert.equal((await statusOf(later)).tour.currentStep, 4);
    assert.equal((await tour(later, { currentStep: 3 })).tour.currentStep, 3, 'back');

    s = await tour(later, { skippedTour: true });
    assert.deepEqual([s.tour.skipped, s.tour.currentStep], [true, 3]);
    s = await tour(later, { currentStep: 5 });
    assert.equal(s.tour.skipped, false, 'taken up again');

    s = await tour(later, { tourCompleted: true });
    assert.deepEqual(s.tour, { started: true, completed: true, skipped: false, currentStep: 8, totalSteps: 8 });
    assert.equal((await tour(later, { currentStep: 7, tourCompleted: false })).tour.completed, true, 'a late answer changes nothing');

    s = await restart(later);
    assert.deepEqual(s.tour, { started: true, completed: false, skipped: false, currentStep: 1, totalSteps: 8 });
  });

  it('has one record when several requests come at once', async () => {
    const who = await oldAccount('old@example.com');
    await Promise.all(Array.from({ length: 8 }, (_, i) => tour(who, { currentStep: i + 1 })));
    assert.equal(await UserOnboarding.countDocuments({ userId: who.id }), 1);
  });

  it('skipped in the dialog has not been started', async () => {
    const who = await signUp('new@example.com');
    const { tour: t } = await tour(who, { skippedTour: true });
    assert.deepEqual([t.started, t.skipped], [false, true]);
  });
});

describe('the setup of a profile', () => {
  it('follows the account’s own data: optional things never stand in the way of 100', async () => {
    const who = await signUp('new@example.com');
    let s = await statusOf(who);
    assert.deepEqual(done(s), ['fullName', 'email', 'phoneNumber']);
    assert.deepEqual([s.setup.percentage, s.setup.isComplete], [50, false]);
    assert.deepEqual(Object.fromEntries(s.setup.tasks.map((t) => [t.key, [t.weight, t.required, t.gain]])), {
      fullName: [15, true, 0],
      email: [20, true, 0],
      phoneNumber: [15, true, 0],
      shippingAddress: [25, true, 50], // everything required is done then
      profilePicture: [10, false, 10],
      notificationPreferences: [15, false, 15],
    });

    await call('patch', '/notifications/preferences', who, { promotionalOffers: { email: true } });
    assert.equal((await statusOf(who)).setup.percentage, 65);

    assert.equal((await call('post', '/users/addresses', who, ADDRESS)).status, 201);
    s = await statusOf(who);
    assert.deepEqual([s.setup.percentage, s.setup.isComplete], [100, true]);
    assert.equal(s.setup.tasks.find((t) => t.key === 'profilePicture')!.gain, 0);

    // The same numbers as on the account page.
    const completion = (await call('get', '/users/profile/completion', who)).body;
    assert.equal(completion.completionPercentage, 100);
    assert.deepEqual(completion.incompleteFields, ['profilePicture']);

    // Done, and the tour as well: the card has nothing left to say.
    assert.equal(s.showWidget, true);
    assert.equal((await tour(who, { tourCompleted: true })).showWidget, false);
  });

  it('can’t be claimed: a page that says so is checked', async () => {
    const who = await signUp('new@example.com');
    const claim = await call('patch', '/onboarding/tasks', who, { role: 'customer', taskId: 'shippingAddress', completed: true });
    assert.deepEqual([claim.status, claim.body.code], [409, 'CONFLICT']);
    assert.ok(!done(await statusOf(who)).includes('shippingAddress'));
    const real = await onboarding(call('patch', '/onboarding/tasks', who, { taskId: 'phoneNumber', completed: true }));
    assert.equal(real.setup.percentage, 50);
    assert.equal((await onboarding(call('patch', '/onboarding/tasks', who, { taskId: 'phoneNumber', completed: false }))).setup.percentage, 50);
    assert.equal((await call('patch', '/onboarding/tasks', who, { taskId: 'firstProduct', completed: true })).status, 400, 'a task of sellers');
  });
});

describe('the setup of a shop', () => {
  it('rises with the approval, the shop’s page and the first product', async () => {
    assert.equal(STORE_TASKS.reduce((n, t) => n + t.weight, 0), 100);
    const who = await newSeller();
    let s = await statusOf(who);
    assert.deepEqual(done(s), ['storeName', 'businessInformation']);
    assert.equal(s.setup.percentage, 30);

    await review(who, 'approved');
    assert.equal((await statusOf(who)).setup.percentage, 45);
    const category = 'electronics';
    await mongoose.connection.collection('categories').updateOne({ slug: category }, { $set: { name: 'Electronics', slug: category, isActive: true } }, { upsert: true });
    await User.updateOne({ _id: who.id }, { $set: { 'seller.contactPhone': '+8801712345678', 'seller.description': 'Phones and more', 'seller.location': 'Dhaka', 'seller.category': category } });
    s = await statusOf(who);
    assert.equal(s.setup.percentage, 75);
    assert.equal(s.setup.tasks.find((t) => t.key === 'firstProduct')!.gain, 25);

    await mongoose.connection.collection('products').insertOne({ title: 'Phone', seller: new mongoose.Types.ObjectId(who.id), price: 100, stock: 1 });
    s = await statusOf(who);
    assert.deepEqual([s.setup.percentage, s.setup.isComplete], [100, true]);
    assert.deepEqual(s.setup.tasks.filter((t) => !t.complete).map((t) => [t.key, t.required]), [['storeLogo', false]]);
  });

  it('never shows 100 while something required is missing', () => {
    const item = { weight: 999, required: true, complete: true };
    assert.equal(setupProgress([{ key: 'a', ...item }, { key: 'b', weight: 1, required: true, complete: false }]).percentage, 99);
    const empty = profileSetup({});
    assert.deepEqual([empty.percentage, empty.isComplete], [0, false]);
  });
});

describe('the card on the dashboard', () => {
  it('can be put away and brought back', async () => {
    const who = await signUp('new@example.com');
    const widget = (dismissed: unknown) => call('patch', '/onboarding/widget', who, { dismissed });
    assert.equal((await onboarding(widget(true))).showWidget, false);
    assert.equal((await statusOf({ ...who, token: await signIn('new@example.com') })).showWidget, false);
    assert.equal((await onboarding(widget(false))).showWidget, true);
    assert.equal((await widget('no')).status, 400);
  });
});

describe('who may do what', () => {
  it('needs a signed-in customer or seller, and only its own role', async () => {
    const who = await signUp('new@example.com');
    const requests: ['get' | 'patch' | 'post', string, object?][] = [
      ['get', '/onboarding/status'],
      ['patch', '/onboarding/tour', { currentStep: 2 }],
      ['post', '/onboarding/tour/restart'],
      ['patch', '/onboarding/tasks', { taskId: 'fullName', completed: true }],
      ['patch', '/onboarding/welcome'],
      ['patch', '/onboarding/widget', { dismissed: true }],
    ];
    for (const [method, path, body] of requests) {
      assert.equal((await call(method, path, undefined, body)).status, 401, path);
      assert.equal((await call(method, path, admin, body)).status, 403, path);
      if (method !== 'get') assert.equal((await call(method, path, who, { ...body, role: 'seller' })).status, 403, path);
    }
    assert.equal(await UserOnboarding.countDocuments(), 1);
    assert.equal((await statusOf(who)).tour.started, false);
  });

  it('never touches or shows another account', async () => {
    const [a, b] = [await signUp('a@example.com'), await signUp('b@example.com')];
    await tour(a, { currentStep: 6 });
    assert.equal((await statusOf(b)).tour.currentStep, 1);
    assert.equal((await call('patch', '/onboarding/tour', b, { currentStep: 3, userId: a.id })).status, 400);
    const { body } = await call('get', '/onboarding/status', a);
    for (const secret of ['Karim', 'a@example.com', '01712345678', a.id]) assert.ok(!JSON.stringify(body).includes(secret), secret);
  });

  it('refuses what makes no sense', async () => {
    const who = await signUp('new@example.com');
    for (const body of [{}, { currentStep: 0 }, { currentStep: 9 }, { currentStep: 1.5 }, { currentStep: '2' }, { currentStep: { $gt: 0 } }, { tourCompleted: 'yes' }, { tourCompleted: true, skippedTour: true }, { role: 'admin', currentStep: 1 }, { percentage: 100 }])
      assert.equal((await call('patch', '/onboarding/tour', who, body)).status, 400, JSON.stringify(body));
    assert.equal((await call('patch', '/onboarding/tasks', who, { taskId: 'everything', completed: true })).status, 400);
  });
});

describe('the account’s data', () => {
  it('includes the tour in the download', async () => {
    const who = await signUp('new@example.com');
    await tour(who, { currentStep: 4 });
    const text = JSON.stringify(await collectAccountData(who.id));
    assert.match(text, /"siteTour":\[\{"for":"customer","step":4,"started":true/);
  });
});
