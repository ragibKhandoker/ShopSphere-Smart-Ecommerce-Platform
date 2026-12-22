// Refer a friend (docs/REFERRALS.md): invitations and their limits, signing up through a link, what completes a
// referral and what undoes it, the coupons, the numbers, and what admins can do.
//
//   npm test
//
// In-memory MongoDB, a stub mailer (emails are recorded, not sent) and a stub for Google's token check.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import type { AdminReferral, Coupon as CouponContract, ReferralEntry, ReferralSettings as Settings } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

const MANY = '100000';
Object.assign(process.env, {
  NODE_ENV: 'test',
  JWT_ACCESS_SECRET: crypto.randomBytes(48).toString('hex'),
  CLIENT_URL: 'https://shop.example.com',
  GOOGLE_CLIENT_ID: 'test-client',
});
for (const name of ['LOGIN', 'REGISTER', 'OTP_VERIFY', 'COUPON_CHECK', 'ORDER_PLACE', 'ORDER_CANCEL', 'REFERRAL_INVITE', 'REFERRAL_CHECK', 'GOOGLE_LOGIN', 'SELLER_ORDER']) {
  process.env[`${name}_RATE_LIMIT`] = MANY;
}
process.env.RATE_LIMIT_MAX_REQUESTS = MANY;
for (const name of ['JWT_SECRET', 'OTP_SECRET', 'EMAIL_WORKER', 'RATE_LIMIT_STORE']) delete process.env[name];

interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}
const outbox: Mail[] = [];
/** The mail server refuses this address for good. */
let refused = '';
mock.module(new URL('../src/config/mailer.ts', import.meta.url).href, {
  namedExports: {
    sendMail: async (mail: Mail) => {
      if (mail.to === refused) throw Object.assign(new Error('No such mailbox'), { responseCode: 550 });
      outbox.push(mail);
    },
    isMailConfigured: () => true,
    verifyMailer: async () => true,
  },
});
let googleProfile = {};
mock.module('google-auth-library', {
  namedExports: {
    OAuth2Client: class {
      verifyIdToken = async () => ({ getPayload: () => googleProfile });
    },
  },
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Order } = await import('../src/models/Order.ts');
const { default: Product } = await import('../src/models/Product.js');
const { default: Coupon } = await import('../src/models/Coupon.ts');
const { default: EmailJob } = await import('../src/models/EmailJob.ts');
const { default: Notification } = await import('../src/models/Notification.ts');
const { default: NotificationPreference } = await import('../src/models/NotificationPreference.ts');
const { default: PendingRegistration } = await import('../src/models/PendingRegistration.ts');
const { default: Referral } = await import('../src/models/Referral.ts');
const { default: ReferralQuota } = await import('../src/models/ReferralQuota.ts');
const { default: ReferralSettings } = await import('../src/models/ReferralSettings.ts');
const { default: AuditLog } = await import('../src/models/AuditLog.ts');
const { processEmailQueue } = await import('../src/services/emailService.ts');
const { queueMissedOrderEmails } = await import('../src/services/orderNotifications.ts');
const { forgetReferralsOf, joinReferral, reviewReferral, sweepReferrals } = await import('../src/services/referralRewards.ts');
const { getReferralSettings, saveReferralSettings } = await import('../src/services/referralSettings.ts');
const { signReferralToken } = await import('../src/utils/referralToken.ts');
const { mailbox } = await import('../src/utils/mailbox.ts');
const { collectAccountData } = await import('../src/services/accountData.ts');

// ---------- Helpers ----------

const DAY_MS = 86_400_000;
const PASSWORD = 'Secret123';
const ADDRESS = { fullName: 'Rahim Ahmed', phone: '+8801712345678', street: 'House 12, Road 5', city: 'Dhaka', state: 'Dhaka', postalCode: '1212', country: 'Bangladesh', isDefault: true };

interface Session {
  id: string;
  email: string;
  token: string;
}
const call = (method: 'get' | 'post' | 'put' | 'patch', path: string, who?: Session, body?: object) => {
  const r = request(app)[method](`/api/v1${path}`);
  if (who) r.set('Authorization', `Bearer ${who.token}`);
  return body ? r.send(body) : r;
};
const ok = async (method: 'get' | 'post' | 'put' | 'patch', path: string, who?: Session, body?: object) => {
  const res = await call(method, path, who, body);
  assert.ok(res.status < 300, `${method} ${path}: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
};
const signIn = async (email: string, role = 'customer'): Promise<Session> => {
  const user = await User.create({ name: 'Rahim Ahmed', email, password: PASSWORD, role, isEmailVerified: true, phone: '01700000001' });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { id: user.id, email, token: res.body.data.accessToken };
};

let rahim: Session;
let karim: Session;
let admin: Session;
let productId: string; // ৳600

const invite = (email: unknown, who = rahim) => call('post', '/referrals/invite', who, { email });
const refuses = async (email: unknown, status: number, code: string, who = rahim) => {
  const res = await invite(email, who);
  assert.deepEqual([res.status, res.body.code], [status, code], JSON.stringify(res.body));
  return res.body;
};
const dashboard = (who = rahim) => ok('get', '/referrals/dashboard', who);
const history = async (query = '', who = rahim): Promise<ReferralEntry[]> => (await ok('get', `/referrals/history${query}`, who)).referrals;
const rewards = async (who: Session): Promise<CouponContract[]> => (await ok('get', '/referrals/rewards', who)).coupons;
const tokenFor = async (who = rahim): Promise<string> => (await ok('get', `/referrals/validate/${(await dashboard(who)).code}`)).token;

const startSignUp = async (email: string, referralToken?: string, extra: object = {}) => {
  const res = await request(app)
    .post('/api/v1/auth/register')
    .send({ accountType: 'customer', name: 'New Friend', email, password: PASSWORD, confirmPassword: PASSWORD, phone: '01800000002', ...(referralToken !== undefined && { referralToken }), ...extra });
  assert.equal(res.status, 202, JSON.stringify(res.body));
  return { email, ticket: res.body.verification.ticket, otp: /\b(\d{6})\b/.exec(outbox.at(-1)!.subject)![1] };
};
const finishSignUp = async (code: object): Promise<Session & { referralCoupon: CouponContract | null }> => {
  const res = await request(app).post('/api/v1/auth/verify-otp').send(code);
  assert.equal(res.status, 201, JSON.stringify(res.body));
  await User.updateOne({ _id: res.body.data.user.id }, { $set: { addresses: [ADDRESS] } });
  return { id: res.body.data.user.id, email: res.body.data.user.email, token: res.body.data.accessToken, referralCoupon: res.body.data.referralCoupon };
};
const join = async (email = 'friend@example.com', referralToken?: string) => finishSignUp(await startSignUp(email, referralToken ?? (await tokenFor())));

/** Waits for what a request started in the background. */
const settle = async () => {
  for (let i = 0; i < 200 && (await Order.exists({ 'pendingEmails.0': { $exists: true } })); i++) await new Promise((r) => setTimeout(r, 10));
  await new Promise((r) => setTimeout(r, 30));
};
const order = async (who: Session, quantity = 2, extra: object = {}) => {
  const addressId = String(((await User.findById(who.id).lean()) as unknown as { addresses: { _id: unknown }[] }).addresses[0]._id);
  const { order: o } = await ok('post', '/orders', who, { items: [{ productId, quantity }], addressId, paymentMethod: 'cod', ...extra });
  await settle();
  return String(o.id);
};
const deliver = async (id: string) => {
  for (const status of ['shipped', 'delivered']) await ok('patch', `/orders/${id}/status`, admin, { status });
  await settle();
};
const referral = async (filter: object = {}) => (await Referral.findOne(filter).lean())! as unknown as Record<string, unknown> & { _id: mongoose.Types.ObjectId };
const status = async () => (await referral()).referralStatus;
const settingsWith = async (change: Partial<Settings>) => saveReferralSettings({ ...(await getReferralSettings()), ...change }, admin.id);
const typesOf = async (who: Session) => (await Notification.find({ user: who.id }).sort({ createdAt: 1, _id: 1 }).lean()).map((n) => n.type);
const invitations = () => outbox.filter((m) => /Invited You/.test(m.subject));

const MODELS = [User, Order, Product, Coupon, EmailJob, Notification, NotificationPreference, PendingRegistration, Referral, ReferralQuota, ReferralSettings, AuditLog] as unknown as mongoose.Model<unknown>[];
let mongod: MongoMemoryServer;
before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all(MODELS.map((m) => m.init()));
  rahim = await signIn('rahim@example.com');
  karim = await signIn('karim@example.com');
  admin = await signIn('admin@example.com', 'admin');
});
after(async () => {
  await settle();
  await mongoose.disconnect();
  await mongod.stop();
});
beforeEach(async () => {
  await settle();
  await processEmailQueue();
  // Through the collection: audit records can't be deleted through their model. These three stay signed in.
  const keep = [rahim, karim, admin].map((s) => new mongoose.Types.ObjectId(s.id));
  await Promise.all(MODELS.map((m) => m.collection.deleteMany(m.modelName === 'User' ? { _id: { $nin: keep } } : {})));
  await User.collection.updateMany({}, { $set: { isActive: true, phone: '01700000001', addresses: [] }, $unset: { referralCode: 1 } });
  outbox.length = 0;
  refused = '';
  const { insertedId } = await Product.collection.insertOne({ title: 'Phone', brand: 'Acme', image: '', price: 600, stock: 1000, sold: 0 });
  productId = String(insertedId);
});

// ---------- The code ----------

describe('the referral code', () => {
  it('is unique per customer and stays the same, also when first asked for many times at once', async () => {
    const codes = (await Promise.all(Array.from({ length: 8 }, () => dashboard()))).map((d) => d.code);
    assert.equal(new Set(codes).size, 1);
    assert.match(codes[0], /^[2-9A-HJKMNP-Z]{10}$/);
    const d = await dashboard();
    assert.deepEqual([d.code, d.link], [codes[0], `https://shop.example.com/register?ref=${codes[0]}`]);
    assert.notEqual((await dashboard(karim)).code, codes[0]);
  });

  it('can be checked by anyone, and tells nothing about its owner', async () => {
    const { code } = await dashboard();
    const res = await call('get', `/referrals/validate/${code.toLowerCase()}`);
    assert.equal(res.status, 200);
    assert.deepEqual(Object.keys(res.body).sort(), ['expiresAt', 'offer', 'success', 'token', 'valid']);
    assert.ok(!JSON.stringify(res.body).includes('rahim') && !JSON.stringify(res.body).includes(rahim.id));
    assert.equal(res.body.offer.friendReward.value, 10);
    const days = (Date.parse(res.body.expiresAt) - Date.now()) / DAY_MS;
    assert.ok(days > 29.9 && days <= 30);
  });

  it('is refused when it is wrong, its owner is blocked, or the programme is off', async () => {
    const { code } = await dashboard();
    const invalid = async (c: string) => {
      const res = await call('get', `/referrals/validate/${encodeURIComponent(c)}`);
      assert.deepEqual([res.status, res.body.code], [404, 'REFERRAL_CODE_INVALID'], c);
    };
    for (const c of ['ZZZZZZZZZZ', 'x', '$ne', 'A'.repeat(300)]) await invalid(c);
    await User.updateOne({ _id: rahim.id }, { $set: { isActive: false } });
    await invalid(code);
    await User.updateOne({ _id: rahim.id }, { $set: { isActive: true } });
    await settingsWith({ enabled: false });
    await invalid(code);
  });

  it('is for customers and sellers, not for guests or admins', async () => {
    for (const path of ['dashboard', 'history', 'rewards']) {
      assert.equal((await call('get', `/referrals/${path}`)).status, 401);
      assert.equal((await call('get', `/referrals/${path}`, admin)).status, 403);
    }
    assert.equal((await call('post', '/referrals/invite', undefined, { email: 'friend@example.com' })).status, 401);
    await refuses('friend@example.com', 403, 'FORBIDDEN', admin);
    await dashboard(await signIn('seller@example.com', 'seller'));
  });
});

// ---------- Inviting ----------

describe('inviting by email', () => {
  it('sends the invitation with the customer’s own link, and records it', async () => {
    const res = await invite('  Friend@Example.com ');
    assert.equal(res.status, 201, JSON.stringify(res.body));
    assert.deepEqual([res.body.referral.friend, res.body.referral.status, res.body.limit.remaining], ['f***@example.com', 'invited', 9]);
    await processEmailQueue();
    const [mail] = invitations();
    const { link } = await dashboard();
    assert.deepEqual([mail.to, mail.subject], ['friend@example.com', 'Your Friend Invited You to ShopSphere! 🎁']);
    for (const part of ['Hello!', 'Your friend has invited you to join ShopSphere.', 'ShopSphere offers a great shopping experience with exciting products and exclusive discounts.', 'Sign up using the referral link below and enjoy your referral reward!', link, '10% off, up to ৳500', 'Happy Shopping!', 'The ShopSphere Team']) {
      assert.ok(mail.text.includes(part), part);
      assert.ok(mail.html.includes(part), `${part} (html)`);
    }
    assert.ok(!`${mail.text}${mail.html}`.includes('Rahim') && !mail.html.includes('rahim@'), 'nothing about the sender');
    const r = await referral();
    assert.deepEqual([String(r.referrerId), r.referredEmail, r.referralStatus, r.source], [rahim.id, 'friend@example.com', 'invited', 'email']);
    assert.deepEqual(await typesOf(rahim), ['referral_invited']);
    assert.equal(outbox.filter((m) => m.to === rahim.email).length, 0, 'no email about an email');
  });

  it('refuses what isn’t an email address, and anything else in the request', async () => {
    for (const email of ['', 'friend', 'a@b', 'a b@example.com', null, 5, { $ne: '' }, ['a@example.com']]) {
      assert.equal((await invite(email)).status, 400, JSON.stringify(email));
    }
    assert.equal((await call('post', '/referrals/invite', rahim, { email: 'friend@example.com', referrerId: karim.id })).status, 400);
    assert.equal(await Referral.countDocuments(), 0);
    assert.equal((await dashboard()).limit.usedToday, 0, 'a refused one costs nothing');
  });

  it('refuses one’s own address, also in another spelling', async () => {
    await refuses('RAHIM@example.com', 400, 'REFERRAL_SELF');
    await refuses('rahim+friend@example.com', 400, 'REFERRAL_SELF');
    assert.equal(mailbox('R.Ahmed+x@googlemail.com'), mailbox('rahmed@gmail.com'));
    assert.notEqual(mailbox('r.ahmed@example.com'), mailbox('rahmed@example.com'));
  });

  it('refuses customers, without saying that they are', async () => {
    const { message } = await refuses('karim@example.com', 409, 'REFERRAL_NOT_POSSIBLE');
    assert.match(message, /may already/);
    assert.equal(await Referral.countDocuments(), 0);
  });

  it('refuses a second invitation while the first is open, also at the same moment', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => invite('friend@example.com')));
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409, 409, 409, 409]);
    assert.equal(results.find((r) => r.status === 409)!.body.code, 'REFERRAL_DUPLICATE');
    assert.equal(await Referral.countDocuments(), 1);
    assert.equal((await dashboard()).limit.usedToday, 1);
    await processEmailQueue();
    assert.equal(invitations().length, 1);
    // Somebody else may invite them too: whose link they use decides.
    assert.equal((await invite('friend@example.com', karim)).status, 201);
  });

  it('an invitation that ran out can be sent again', async () => {
    await invite('friend@example.com');
    await Referral.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await history())[0].status, 'expired', 'before the sweep has seen it');
    assert.equal((await invite('friend@example.com')).status, 201);
    assert.deepEqual((await history()).map((r) => r.status), ['invited', 'expired']);
  });

  it('one that can’t be delivered ends, and the address can be invited again', async () => {
    refused = 'friend@example.com';
    await invite('friend@example.com');
    await processEmailQueue();
    const [entry] = await history();
    assert.deepEqual([entry.status, entry.note], ['cancelled', 'The invitation email couldn’t be delivered']);
    assert.equal((await dashboard()).stats.invitationsSent, 0);
    refused = '';
    assert.equal((await invite('friend@example.com')).status, 201);
  });

  it('is off when an admin switched it off', async () => {
    await settingsWith({ enabled: false });
    await refuses('friend@example.com', 409, 'REFERRAL_DISABLED');
    assert.equal((await dashboard()).program.enabled, false);
  });
});

describe('the limits', () => {
  it('ten a day, then the next day again', async () => {
    for (let i = 0; i < 10; i++) assert.equal((await invite(`f${i}@example.com`)).status, 201);
    const body = await refuses('late@example.com', 429, 'REFERRAL_DAILY_LIMIT');
    assert.equal(body.message, 'You have reached your daily referral invitation limit. Please try again tomorrow.');
    assert.ok(body.retryAfter > 0 && body.retryAfter <= 86_400);
    const { limit } = await dashboard();
    assert.deepEqual([limit.daily, limit.usedToday, limit.remaining], [10, 10, 0]);
    // Midnight in Bangladesh is 18:00 UTC.
    assert.match(limit.resetsAt, /T18:00:00\.000Z$/);
    assert.equal((await invite('late@example.com', karim)).status, 201, 'everyone has their own');

    mock.timers.enable({ apis: ['Date'], now: Date.parse(limit.resetsAt) + 1000 });
    try {
      const { limitOf, takeToday } = await import('../src/services/referralQuota.ts');
      assert.equal((await limitOf(rahim.id, 10)).remaining, 10);
      assert.ok(await takeToday(rahim.id, 10));
    } finally {
      mock.timers.reset();
    }
  });

  it('can’t be passed by sending many at once', async () => {
    const results = await Promise.all(Array.from({ length: 25 }, (_, i) => invite(`p${i}@example.com`)));
    assert.equal(results.filter((r) => r.status === 201).length, 10);
    assert.ok(results.filter((r) => r.status !== 201).every((r) => r.body.code === 'REFERRAL_DAILY_LIMIT'));
    assert.equal(await Referral.countDocuments(), 10);
  });

  it('follows the admin’s setting at once', async () => {
    await settingsWith({ dailyInviteLimit: 2 });
    await invite('a1@example.com');
    await invite('a2@example.com');
    await refuses('a3@example.com', 429, 'REFERRAL_DAILY_LIMIT');
    await settingsWith({ dailyInviteLimit: 3 });
    assert.equal((await invite('a3@example.com')).status, 201);
  });

  it('three to one address in 30 days, from everybody together', async () => {
    const others = await Promise.all([1, 2].map((n) => signIn(`c${n}@example.com`)));
    for (const who of [rahim, karim, others[0]]) assert.equal((await invite('friend@example.com', who)).status, 201);
    await refuses('friend@example.com', 429, 'REFERRAL_EMAIL_LIMIT', others[1]);
    assert.equal((await dashboard(others[1])).limit.usedToday, 0, 'the day’s place is given back');
    await ReferralQuota.updateOne({ _id: /^to:/ }, { $set: { 'uses.0.at': new Date(Date.now() - 31 * DAY_MS) } });
    assert.equal((await invite('friend@example.com', others[1])).status, 201);
  });

  it('keeps no address in the counters', async () => {
    await invite('friend@example.com');
    assert.ok(!JSON.stringify(await ReferralQuota.find().lean()).includes('friend@'));
  });

  it('has a request limit of its own', async () => {
    process.env.REFERRAL_INVITE_RATE_LIMIT = '2';
    try {
      const who = await signIn('busy@example.com');
      for (let i = 0; i < 2; i++) assert.equal((await invite('nonsense', who)).status, 400);
      await refuses('nonsense', 429, 'RATE_LIMITED', who);
    } finally {
      process.env.REFERRAL_INVITE_RATE_LIMIT = MANY;
    }
  });
});

// ---------- Joining ----------

describe('joining through a link', () => {
  it('connects the account to the referrer and gives the friend a coupon of their own', async () => {
    await invite('friend@example.com');
    const friend = await join();
    assert.match(friend.referralCoupon!.code, /^REF-FRIEND-[2-9A-HJKMNP-Z]{8}$/);
    const { type, value, maxDiscount, minPurchase, usageLimit, state, category, referralRole } = friend.referralCoupon!;
    assert.deepEqual({ type, value, maxDiscount, minPurchase, usageLimit, state, category, referralRole }, { type: 'percentage', value: 10, maxDiscount: 500, minPurchase: 1000, usageLimit: 1, state: 'active', category: 'referral', referralRole: 'friend' });
    const days = (Date.parse(friend.referralCoupon!.expiresAt) - Date.now()) / DAY_MS;
    assert.ok(days >= 30 && days <= 31);

    const user = (await User.findById(friend.id).select('+referredBy +referralJoinedAt +referralPending').lean()) as unknown as Record<string, unknown>;
    assert.equal(String(user.referredBy), rahim.id);
    assert.ok(user.referralJoinedAt && !user.referralPending);
    const r = await referral();
    assert.deepEqual([await Referral.countDocuments(), String(r.referredUserId), r.referralStatus, r.source], [1, friend.id, 'registered', 'email']);
    assert.ok((await typesOf(friend)).includes('referral_welcome'));
    assert.deepEqual(await typesOf(rahim), ['referral_invited', 'referral_joined']);
    await processEmailQueue();
    assert.ok(outbox.some((m) => m.to === friend.email && m.text.includes(friend.referralCoupon!.code)));
    const told = outbox.find((m) => m.to === rahim.email && /joined/.test(m.subject))!;
    assert.ok(!told.text.includes('friend@example.com') && !told.text.includes('New Friend'));
    assert.deepEqual(await rewards(rahim), [], 'nothing for the referrer yet');
    assert.ok(!JSON.stringify((await ok('get', '/auth/me', friend)).user).includes('referr'));
  });

  it('works without an invitation, by sharing the link', async () => {
    await join();
    const [entry] = await history();
    assert.deepEqual([entry.source, entry.status, entry.invitedAt], ['link', 'registered', null]);
    assert.deepEqual((await dashboard()).stats, { invitationsSent: 0, registeredFriends: 1, successful: 0, pending: 1, rewardsEarned: 0, rewardsAvailable: 0 });
  });

  it('works with Google for a new account only', async () => {
    const referralToken = await tokenFor();
    googleProfile = { sub: 'g-1', email: 'friend@gmail.com', email_verified: true, name: 'New Friend' };
    const first = await call('post', '/auth/google', undefined, { credential: 'x', referralToken });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.match(first.body.data.referralCoupon.code, /^REF-FRIEND-/);
    const again = await call('post', '/auth/google', undefined, { credential: 'x', referralToken: await tokenFor(karim) });
    assert.deepEqual([again.status, again.body.data.referralCoupon], [200, null]);
    googleProfile = { sub: 'g-2', email: 'karim@example.com', email_verified: true, name: 'Karim' };
    assert.equal((await call('post', '/auth/google', undefined, { credential: 'x', referralToken })).body.data.referralCoupon, null);
    assert.deepEqual([await Referral.countDocuments(), String((await referral()).referrerId)], [1, rahim.id]);
  });

  it('never trusts the browser: forged, damaged and old tokens are ignored, the sign-up still works', async () => {
    const { code } = await dashboard();
    const good = await tokenFor();
    const bad = [code, '', 'x.y.z', `${good}x`, good.replace(code, (await dashboard(karim)).code), signReferralToken(code, new Date(Date.now() - 1000)), signReferralToken('ZZZZZZZZZZ', new Date(Date.now() + DAY_MS))];
    for (const [i, token] of bad.entries()) assert.equal((await join(`n${i}@example.com`, token)).referralCoupon, null, token);
    assert.equal(await Referral.countDocuments(), 0);
    for (const extra of [{ referredBy: rahim.id }, { referralCode: code }]) {
      const res = await request(app).post('/api/v1/auth/register').send({ accountType: 'customer', name: 'X Y', email: 'z@example.com', password: PASSWORD, confirmPassword: PASSWORD, ...extra });
      assert.equal(res.status, 400);
    }
  });

  it('not for the referrer’s own second address, nor once the invitation ran out', async () => {
    assert.equal((await join('rahim+2@example.com')).referralCoupon, null);
    await invite('friend@example.com');
    await Referral.updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await join('friend@example.com')).referralCoupon, null);
    assert.equal((await referral()).referredUserId, undefined);
  });

  it('gives the same answer for an address that has an account, and changes nothing', async () => {
    const referralToken = await tokenFor();
    const body = (email: string) => ({ accountType: 'customer', name: 'Karim Uddin', email, password: PASSWORD, confirmPassword: PASSWORD, referralToken });
    const [known, fresh] = [await request(app).post('/api/v1/auth/register').send(body('karim@example.com')), await request(app).post('/api/v1/auth/register').send(body('fresh@example.com'))];
    assert.deepEqual([known.status, Object.keys(known.body.verification)], [fresh.status, Object.keys(fresh.body.verification)]);
    assert.equal(await PendingRegistration.countDocuments({ referredBy: { $exists: true } }), 1);
  });

  it('one referrer for good: the first link that was used for the sign-up', async () => {
    await invite('friend@example.com', karim);
    const friend = await join();
    await joinReferral({ _id: friend.id, email: friend.email, referredBy: karim.id });
    await User.updateOne({ _id: friend.id }, { $set: { referredBy: karim.id } });
    const user = (await User.findById(friend.id).select('+referredBy').lean()) as unknown as { referredBy: unknown };
    assert.equal(String(user.referredBy), rahim.id);
    assert.deepEqual((await history('', karim)).map((r) => r.status), ['invited']);
    assert.equal(await Coupon.countDocuments({ category: 'referral' }), 1);
  });

  it('finishing it many times, also at once, gives one referral, one coupon and one message', async () => {
    const friend = await join();
    await User.updateOne({ _id: friend.id }, { $set: { referralPending: true, createdAt: new Date(Date.now() - 120_000) } }, { timestamps: false });
    await Promise.all(Array.from({ length: 6 }, () => joinReferral({ _id: friend.id, email: friend.email, referredBy: rahim.id })));
    assert.deepEqual([await Referral.countDocuments(), await Coupon.countDocuments({ category: 'referral' }), await Notification.countDocuments({ type: 'referral_joined' })], [1, 1, 1]);
  });

  it('is finished later when the server stopped in between', async () => {
    const friend = await finishSignUp(await startSignUp('friend@example.com'));
    await User.collection.updateOne({ _id: new mongoose.Types.ObjectId(friend.id) }, { $set: { referredBy: new mongoose.Types.ObjectId(rahim.id), referralPending: true, createdAt: new Date(Date.now() - 120_000) } });
    await sweepReferrals();
    assert.equal(await status(), 'registered');
    assert.equal((await rewards(friend)).length, 1);
    assert.equal(await User.countDocuments({ referralPending: true }), 0);
  });

  it('a shared phone is shown to admins and stops nothing', async () => {
    await User.updateOne({ _id: rahim.id }, { $set: { phone: '+8801800000002' } });
    assert.ok((await join()).referralCoupon);
    const r = await referral();
    assert.ok((r.flags as string[]).includes('same_phone') && r.suspicious);
  });
});

// ---------- The reward ----------

describe('the friend’s order', () => {
  it('rewards the referrer once it is delivered and paid, not before', async () => {
    await invite('friend@example.com');
    const friend = await join();
    const id = await order(friend);
    assert.equal(await status(), 'pending_purchase');
    assert.deepEqual([(await history())[0].purchase, (await rewards(rahim)).length], ['ordered', 0]);
    await ok('patch', `/orders/${id}/status`, admin, { status: 'shipped' });
    await settle();
    assert.equal((await rewards(rahim)).length, 0);
    await ok('patch', `/orders/${id}/status`, admin, { status: 'delivered' });
    await settle();

    const r = await referral();
    assert.deepEqual([r.referralStatus, String(r.qualifyingOrderId), r.rewardStatus], ['completed', id, 'issued']);
    const [coupon] = await rewards(rahim);
    assert.match(coupon.code, /^REF-REWARD-/);
    assert.deepEqual([coupon.value, coupon.maxDiscount, coupon.minPurchase, coupon.referralRole], [10, 500, 1000, 'referrer']);
    const [entry] = await history();
    assert.deepEqual([entry.purchase, entry.reward, Boolean(entry.completedAt)], ['completed', 'earned', true]);
    assert.deepEqual((await dashboard()).stats, { invitationsSent: 1, registeredFriends: 1, successful: 1, pending: 0, rewardsEarned: 1, rewardsAvailable: 1 });
    await processEmailQueue();
    assert.equal(outbox.filter((m) => m.to === rahim.email && m.text.includes(coupon.code)).length, 1);
    assert.deepEqual((await typesOf(rahim)).slice(-1), ['referral_reward']);
  });

  it('below the minimum nothing happens, and a later one that is big enough counts', async () => {
    const friend = await join();
    await deliver(await order(friend, 1));
    assert.equal(await status(), 'registered');
    await deliver(await order(friend, 2));
    assert.equal(await status(), 'completed');
    await deliver(await order(friend, 3));
    assert.equal((await rewards(rahim)).length, 1, 'only the first one counts');
  });

  it('the minimum is about the products, before a discount', async () => {
    const friend = await join();
    await deliver(await order(friend, 2, { couponCode: friend.referralCoupon!.code }));
    assert.equal(await status(), 'completed');
  });

  it('cancelled before it arrives: no reward, and another order can still count', async () => {
    const friend = await join();
    const id = await order(friend);
    await ok('post', `/orders/${id}/cancel`, friend, { reason: 'changed_mind' });
    await settle();
    assert.deepEqual([await status(), (await rewards(rahim)).length], ['registered', 0]);
    await deliver(await order(friend));
    assert.equal(await status(), 'completed');
  });

  it('follows the admin’s rules: an earlier status, another minimum', async () => {
    await settingsWith({ minQualifyingPurchase: 500, referrerReward: { type: 'fixed', value: 150, maxDiscount: null, minPurchase: 0 } });
    await deliver(await order(await join(), 1));
    const [coupon] = await rewards(rahim);
    assert.deepEqual([coupon.type, coupon.value, coupon.maxDiscount, coupon.description], ['fixed', 150, null, '৳150 off one order.']);
    // Raising the minimum later doesn't undo it.
    await settingsWith({ minQualifyingPurchase: 5000 });
    await reviewReferral(String((await referral()).referredUserId));
    assert.equal(await status(), 'completed');
  });

  it('looking at it many times at once gives one reward', async () => {
    const friend = await join();
    const id = await order(friend);
    await Order.updateOne({ _id: id }, { $set: { status: 'delivered', paymentStatus: 'paid', paidAt: new Date() } });
    assert.deepEqual(await Promise.all(Array.from({ length: 10 }, () => reviewReferral(friend.id))), Array(10).fill(true));
    assert.deepEqual([await Coupon.countDocuments({ referralRole: 'referrer' }), await Notification.countDocuments({ type: 'referral_reward' }), await EmailJob.countDocuments({ key: /:reward$/ })], [1, 1, 1]);
    assert.equal((await referral()).rewardStatus, 'issued');
  });

  it('is finished later when the server stopped before the coupon was made', async () => {
    const friend = await join();
    const id = await order(friend);
    await Order.updateOne({ _id: id }, { $set: { status: 'delivered', paymentStatus: 'paid' } });
    await Referral.updateOne({}, { $set: { referralStatus: 'completed', qualifyingOrderId: id, qualifyingMin: 1000, rewardStatus: 'pending', updatedAt: new Date(Date.now() - 120_000) } }, { timestamps: false });
    await sweepReferrals();
    assert.equal((await rewards(rahim)).length, 1);
    // The same for an order whose news was never passed on.
    const second = await join('second@example.com');
    const other = await order(second);
    await Order.updateOne({ _id: other }, { $set: { status: 'delivered', paymentStatus: 'paid', updatedAt: new Date(Date.now() - 120_000) }, $push: { pendingEmails: 'paid' } }, { timestamps: false });
    await queueMissedOrderEmails();
    assert.equal((await rewards(rahim)).length, 2);
  });

  it('a blocked referrer gets nothing', async () => {
    const friend = await join();
    await User.updateOne({ _id: rahim.id }, { $set: { isActive: false } });
    await deliver(await order(friend));
    assert.equal((await referral()).rewardStatus, 'withheld');
    assert.equal(await Coupon.countDocuments({ referralRole: 'referrer' }), 0);
  });
});

describe('a refund of the qualifying order', () => {
  const completed = async () => {
    const friend = await join();
    const id = await order(friend);
    await deliver(id);
    return { friend, id };
  };
  const takeItBack = async (id: string) => {
    await ok('post', `/admin/orders/${id}/cancel`, admin, { items: [{ productId, quantity: 2 }], reason: 'other', override: true, description: 'It came back' });
    await settle();
  };

  it('takes back a reward that wasn’t used, for good', async () => {
    const { friend, id } = await completed();
    await takeItBack(id);
    const r = await referral();
    assert.deepEqual([r.referralStatus, r.cancelReason, r.rewardStatus], ['cancelled', 'order_refunded', 'revoked']);
    const [coupon] = await rewards(rahim);
    assert.equal(coupon.state, 'disabled');
    const [entry] = await history();
    assert.deepEqual([entry.status, entry.purchase, entry.reward], ['cancelled', 'cancelled', 'revoked']);
    const { stats } = await dashboard();
    assert.deepEqual([stats.successful, stats.rewardsEarned, stats.rewardsAvailable], [0, 0, 0]);
    assert.equal((await rewards(friend))[0].state, 'active', 'the friend did join');
    // Ordering again doesn't start it over.
    await deliver(await order(friend));
    assert.deepEqual([await status(), await Coupon.countDocuments({ referralRole: 'referrer' })], ['cancelled', 1]);
  });

  it('a reward that was used stays, and admins are shown it', async () => {
    const { id } = await completed();
    await User.updateOne({ _id: rahim.id }, { $set: { addresses: [ADDRESS] } });
    const [coupon] = await rewards(rahim);
    await order(rahim, 2, { couponCode: coupon.code });
    await takeItBack(id);
    const r = await referral();
    assert.deepEqual([r.referralStatus, r.rewardStatus, r.suspicious, (r.flags as string[]).includes('reward_spent')], ['cancelled', 'spent', true, true]);
    assert.equal((await rewards(rahim))[0].state, 'used');
  });
});

describe('using the coupons', () => {
  it('works once, only for their owner, and only from the minimum', async () => {
    const friend = await join();
    const code = friend.referralCoupon!.code;
    const check = (who: Session, quantity = 2) => call('post', '/coupons/validate', who, { code, items: [{ productId, quantity }] });
    assert.equal((await check(rahim)).body.code, 'COUPON_NOT_YOURS');
    assert.equal((await check(friend, 1)).body.code, 'COUPON_MIN_PURCHASE');
    assert.equal((await check(friend)).body.discount, 120);
    await Product.updateOne({ _id: productId }, { $set: { price: 6000 } });
    assert.equal((await check(friend)).body.discount, 500, 'never more than the maximum');
    await Product.updateOne({ _id: productId }, { $set: { price: 600 } });
    await order(friend, 2, { couponCode: code });
    assert.equal((await check(friend)).body.code, 'COUPON_USED');
    const addressId = String(((await User.findById(friend.id).lean()) as unknown as { addresses: { _id: unknown }[] }).addresses[0]._id);
    const again = await call('post', '/orders', friend, { items: [{ productId, quantity: 2 }], addressId, paymentMethod: 'cod', couponCode: code });
    assert.equal(again.body.code, 'COUPON_USED');
  });

  it('is among the customer’s coupons', async () => {
    const friend = await join();
    const { coupons } = await ok('get', '/coupons/my-coupons', friend);
    assert.deepEqual(coupons.map((c: CouponContract) => c.category).sort(), ['referral', 'welcome']);
  });

  it('reminds once, three days before the end, unless it was used', async () => {
    const friend = await join();
    const set = (fields: object) => Coupon.collection.updateOne({ code: friend.referralCoupon!.code }, { $set: fields });
    await set({ createdAt: new Date(Date.now() - 27 * DAY_MS) });
    await sweepReferrals();
    assert.ok(!(await typesOf(friend)).includes('coupon_expiring'), 'too early');
    await set({ expiresAt: new Date(Date.now() + 2 * DAY_MS), usedCount: 1 });
    await sweepReferrals();
    assert.ok(!(await typesOf(friend)).includes('coupon_expiring'), 'used');
    await set({ usedCount: 0 });
    await sweepReferrals();
    await sweepReferrals();
    assert.equal((await typesOf(friend)).filter((t) => t === 'coupon_expiring').length, 1);
    await processEmailQueue();
    assert.equal(outbox.filter((m) => /expires soon/.test(m.subject)).length, 1);
  });
});

// ---------- Settings, history, the sweep ----------

describe('what people are told', () => {
  it('follows their settings, on the site and by email', async () => {
    await ok('patch', '/notifications/preferences', rahim, { referralUpdates: { inApp: false, email: true } });
    await join();
    assert.deepEqual(await typesOf(rahim), []);
    await processEmailQueue();
    assert.equal(outbox.filter((m) => m.to === rahim.email).length, 1);
    await ok('patch', '/notifications/preferences', rahim, { referralUpdates: { inApp: true, email: false } });
    await join('second@example.com');
    await processEmailQueue();
    assert.deepEqual([await typesOf(rahim), outbox.filter((m) => m.to === rahim.email).length], [['referral_joined'], 1]);
  });
});

describe('the history', () => {
  it('is in pages, can be filtered, and hides who the friends are', async () => {
    for (let i = 0; i < 8; i++) await invite(`f${i}@example.com`);
    await join('f0@example.com');
    const page = await ok('get', '/referrals/history?page=2&limit=3', rahim);
    assert.deepEqual([page.referrals.length, page.total, page.page, page.pages], [3, 8, 2, 3]);
    assert.deepEqual((await history('?status=registered')).map((r) => r.friend), ['f***@example.com']);
    assert.equal((await history('?status=invited')).length, 7);
    const all = JSON.stringify(await history('?limit=50'));
    for (const secret of ['f0@', 'New Friend', 'userId', 'referredUserId', 'flags', 'order']) assert.ok(!all.includes(secret), secret);
    assert.deepEqual(await history('', karim), [], 'only one’s own');
    assert.equal((await call('get', '/referrals/history?status=nonsense', rahim)).status, 400);
  });

  it('notes the invitations that ran out', async () => {
    await invite('friend@example.com');
    await sweepReferrals(new Date(Date.now() + 31 * DAY_MS));
    const r = await referral();
    assert.deepEqual([r.referralStatus, r.open], ['expired', undefined]);
    assert.equal((await dashboard()).stats.pending, 0);
  });
});

// ---------- Deleting the account ----------

describe('an account that is deleted', () => {
  it('leaves no address behind, and what was open ends', async () => {
    await invite('friend@example.com');
    await invite('other@example.com');
    await join('friend@example.com');
    await forgetReferralsOf(rahim.id, rahim.email);
    assert.equal(await Referral.countDocuments({ referredEmail: { $exists: true } }), 0);
    assert.deepEqual((await Referral.find().lean()).map((r) => [r.referralStatus, r.cancelReason]), [['cancelled', 'account_closed'], ['cancelled', 'account_closed']]);
  });

  it('the download has the invitations, but not who came through a shared link', async () => {
    await invite('friend@example.com');
    await join('quiet@example.com');
    const data = (await collectAccountData(rahim.id, 'json'))!;
    assert.deepEqual(data.referrals.map((r) => [r.invitedEmail, r.status]).sort(), [['', 'registered'], ['friend@example.com', 'invited']]);
    assert.ok(!JSON.stringify(data).includes('quiet@'));
  });
});

// ---------- Admin ----------

describe('admins', () => {
  const list = async (query = ''): Promise<{ referrals: AdminReferral[]; counts: Record<string, number> }> => ok('get', `/admin/referrals${query}`, admin);

  it('nobody else gets in', async () => {
    for (const [method, path] of [['get', ''], ['get', '/stats'], ['get', '/settings'], ['put', '/settings'], ['patch', `/${rahim.id}`]] as const) {
      assert.equal((await call(method, `/admin/referrals${path}`)).status, 401);
      assert.equal((await call(method, `/admin/referrals${path}`, rahim)).status, 403);
    }
  });

  it('see every referral, can search, and get the totals', async () => {
    await invite('friend@example.com');
    await invite('waiting@example.com', karim);
    const friend = await join();
    await deliver(await order(friend, 2, { couponCode: friend.referralCoupon!.code }));
    const { referrals, counts } = await list();
    assert.equal(referrals.length, 2);
    assert.deepEqual([counts.all, counts.completed, counts.invited, counts.expired], [2, 1, 1, 0]);
    const [done] = (await list('?status=completed')).referrals;
    assert.deepEqual([done.referrer?.email, done.friend?.id, done.friendCoupon?.state, done.referrerCoupon?.state, Boolean(done.order)], ['rahim@example.com', friend.id, 'used', 'active', true]);
    assert.equal((await list('?search=waiting')).referrals.length, 1);
    assert.equal((await list('?search=karim@')).referrals[0].email, 'waiting@example.com');
    assert.equal((await list('?search=.*')).referrals.length, 0, 'text, not a pattern');
    const { stats } = await ok('get', '/admin/referrals/stats', admin);
    assert.deepEqual({ ...stats, suspicious: 0 }, { invitationsSent: 2, registered: 1, successful: 1, pending: 1, rewardsIssued: 2, rewardsUsed: 1, discountGiven: 120, suspicious: 0 });
  });

  it('change the rules: for new coupons only, with bad values refused, and it is written down', async () => {
    const before = await join();
    const { settings } = await ok('get', '/admin/referrals/settings', admin);
    const next: Settings = { ...settings, dailyInviteLimit: 5, friendReward: { type: 'fixed', value: 200, maxDiscount: 50, minPurchase: 1500 }, couponValidityDays: 10 };
    const saved = (await ok('put', '/admin/referrals/settings', admin, next)).settings;
    assert.deepEqual([saved.dailyInviteLimit, saved.friendReward], [5, { type: 'fixed', value: 200, maxDiscount: null, minPurchase: 1500 }]);
    const friend = await join('second@example.com');
    assert.deepEqual([friend.referralCoupon!.type, friend.referralCoupon!.value, friend.referralCoupon!.minPurchase], ['fixed', 200, 1500]);
    assert.equal((await rewards(before))[0].value, 10);
    const bad: object[] = [{ dailyInviteLimit: 0 }, { dailyInviteLimit: '5' }, { dailyInviteLimit: 1.5 }, { enabled: 'yes' }, { qualifyingStatus: 'paid' }, { friendReward: { ...settings.friendReward, value: 95 } }, { friendReward: null }, { attributionDays: 9999 }, { extra: 1 }];
    for (const change of bad) assert.equal((await call('put', '/admin/referrals/settings', admin, { ...settings, ...change })).status, 400, JSON.stringify(change));
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(await AuditLog.countDocuments({ action: 'referral.settings_updated' }), 1);
  });

  it('clear a suspicion, or stop a referral and its unused coupons', async () => {
    await User.updateOne({ _id: rahim.id }, { $set: { phone: '01800000002' } });
    const friend = await join();
    const [flagged] = (await list('?status=suspicious')).referrals;
    assert.ok(flagged.flags.includes('same_phone'));
    const seen = (await ok('patch', `/admin/referrals/${flagged.id}`, admin, { action: 'approve', note: 'Brothers' })).referral;
    assert.deepEqual([seen.suspicious, seen.status, seen.note], [false, 'registered', 'Brothers']);
    assert.equal((await list('?status=suspicious')).referrals.length, 0);

    await deliver(await order(friend));
    const stopped = (await ok('patch', `/admin/referrals/${flagged.id}`, admin, { action: 'cancel', note: 'Fake accounts' })).referral;
    assert.deepEqual([stopped.status, stopped.referrerCoupon.state, stopped.friendCoupon.state], ['cancelled', 'disabled', 'disabled']);
    const [entry] = await history();
    assert.deepEqual([entry.status, entry.note], ['cancelled', 'Cancelled by ShopSphere'], 'the customer doesn’t see the note');
    assert.equal((await call('patch', `/admin/referrals/${flagged.id}`, admin, { action: 'cancel' })).status, 409);
    assert.equal((await call('patch', `/admin/referrals/${rahim.id}`, admin, { action: 'approve' })).status, 404);
    assert.equal((await call('patch', `/admin/referrals/${flagged.id}`, admin, { action: 'delete' })).status, 400);
  });
});
