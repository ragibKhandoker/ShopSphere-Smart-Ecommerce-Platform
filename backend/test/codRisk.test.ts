// Fake COD order risk detection (docs/COD_RISK.md).
//
//   npm test
//
// The scoring is checked directly with known signals; the rest runs end to end against an in-memory MongoDB through
// the real API: customers place, cancel and verify COD orders, sellers mark failed deliveries, admins review.

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, before, beforeEach, describe, it, mock } from 'node:test';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = crypto.randomBytes(48).toString('hex');
delete process.env.OPENAI_API_KEY;
process.env.SEMANTIC_EMBEDDING_WORKER = 'off';
process.env.ASSISTANT_EVALUATION_WORKER = 'off';
process.env.LISTING_MODERATION_WORKER = 'off';
process.env.IMAGE_HASHING_ENABLED = 'false';
process.env.LOGIN_RATE_LIMIT = '10000';
process.env.ORDER_PLACE_RATE_LIMIT = '10000';
process.env.ORDER_CANCEL_RATE_LIMIT = '10000';
process.env.COD_VERIFICATION_RATE_LIMIT = '10000';
process.env.COD_RISK_ANALYZE_RATE_LIMIT = '10000';
process.env.LISTING_MODERATION_RATE_LIMIT = '10000';
// Codes go to a (fake) SMS gateway, so the test can read them.
process.env.COD_SMS_WEBHOOK_URL = 'https://sms.example.test/send';
process.env.COD_OTP_RESEND_COOLDOWN_SECONDS = '10';

mock.module(new URL('../src/services/semanticSearch/searchIndexes.ts', import.meta.url).href, {
  namedExports: {
    vectorIndexDefinition: () => ({}),
    textIndexDefinition: () => ({}),
    searchIndexStates: async () => ({ vector: 'missing', text: 'missing', problem: null }),
    forgetIndexStates: () => {},
    ensureSearchIndexes: async () => ({ vector: 'unchanged', text: 'unchanged' }),
  },
});

const sms: { to: string; message: string }[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
  if (String(input).startsWith('https://sms.example.test')) {
    sms.push(JSON.parse(String(init?.body)) as { to: string; message: string });
    return new Response('{}', { status: 200 });
  }
  return realFetch(input, init);
}) as typeof fetch;

const { default: app } = await import('../src/app.js');
const { default: Product } = await import('../src/models/Product.js');
const { default: Category } = await import('../src/models/Category.js');
const { default: User } = await import('../src/models/User.js');
const { default: Order } = await import('../src/models/Order.ts');
const { default: CODRiskAssessment } = await import('../src/models/CODRiskAssessment.ts');
const { default: CustomerCODRiskProfile } = await import('../src/models/CustomerCODRiskProfile.ts');
const { default: CODContactAttempt } = await import('../src/models/CODContactAttempt.ts');
const { default: CODPhoneVerification } = await import('../src/models/CODPhoneVerification.ts');
const { default: Notification } = await import('../src/models/Notification.ts');
const S = await import('../src/services/codRisk/codRiskDetection.service.ts');
const { codRiskConfig } = await import('../src/config/codRisk.ts');

// ---------- The scoring on its own ----------

const clean: Parameters<typeof S.scoreCodRisk>[0] = {
  previousOrders: 0,
  deliveredOrders: 0,
  customerCancellations: 0,
  cancellationsLast7Days: 0,
  cancellationsLast30Days: 0,
  quickCancellations: 0,
  failedDeliveriesCustomer: 0,
  failedDeliveriesOther: 0,
  failedDeliveriesUnknown: 0,
  contactsUnreachable: 0,
  contactsBadNumber: 0,
  contactsReached: 0,
  ordersWithFailedContact: 0,
  ordersLastHour: 1,
  ordersLastDay: 1,
  openCodOrders: 0,
  phoneValid: true,
  phoneVerifiedBefore: false,
  phoneDeliveredBefore: false,
  sharedPhoneAccounts: 0,
  accountAgeDays: 400,
  orderTotal: 1500,
  distinctPhones30d: 1,
  distinctAddresses30d: 1,
  otpFailures: 0,
};
const score = (over: Partial<typeof clean>) => S.scoreCodRisk({ ...clean, ...over }, codRiskConfig());

describe('scoring', () => {
  it('1. a first COD order with no history is LOW and allowed', () => {
    const r = score({});
    assert.equal(r.riskLevel, 'LOW');
    assert.equal(r.riskStatus, 'APPROVED');
    assert.equal(r.recommendedAction, 'ALLOW');
    assert.ok(r.riskScore < 25);
    assert.ok(r.reasons.length > 0);
  });

  it('2. a loyal customer with a verified phone scores 0', () => {
    const r = score({ previousOrders: 12, deliveredOrders: 12, phoneDeliveredBefore: true });
    assert.equal(r.riskScore, 0);
  });

  it('3. one cancellation, one missed call or one shared phone never decide anything', () => {
    assert.equal(score({ previousOrders: 3, deliveredOrders: 2, customerCancellations: 1, cancellationsLast7Days: 1 }).breakdown.cancellation, 0);
    assert.equal(score({ contactsUnreachable: 1, ordersWithFailedContact: 1 }).breakdown.unreachable, 0);
    assert.equal(score({ sharedPhoneAccounts: 1 }).riskLevel, 'LOW');
  });

  it('4. many quick, recent cancellations reach the cancellation maximum and no more', () => {
    const r = score({ previousOrders: 5, customerCancellations: 5, cancellationsLast7Days: 5, cancellationsLast30Days: 5, quickCancellations: 5 });
    assert.equal(r.breakdown.cancellation, 25);
    assert.ok(r.signals.some((s) => s.code === 'QUICK_CANCELLATIONS'));
  });

  it('5. courier and weather failures never count against the customer; refusals do', () => {
    assert.equal(score({ failedDeliveriesOther: 6 }).breakdown.failedDelivery, 0);
    const refused = score({ failedDeliveriesCustomer: 2 });
    assert.ok(refused.breakdown.failedDelivery >= 15, String(refused.breakdown.failedDelivery));
    // A customer who usually takes their parcels gets half the points off at most.
    const usual = score({ failedDeliveriesCustomer: 2, deliveredOrders: 18, previousOrders: 20 });
    assert.ok(usual.breakdown.failedDelivery < refused.breakdown.failedDelivery);
  });

  it('6. calls that got through take points off unreachability', () => {
    const unreachable = score({ contactsUnreachable: 4, ordersWithFailedContact: 2 });
    const reached = score({ contactsUnreachable: 4, ordersWithFailedContact: 2, contactsReached: 2 });
    assert.ok(unreachable.breakdown.unreachable > reached.breakdown.unreachable);
    assert.ok(unreachable.breakdown.unreachable <= 20);
  });

  it('7. levels follow the thresholds 25 / 50 / 75 and decide the action', () => {
    const cfg = codRiskConfig();
    assert.equal(S.levelOf(24, cfg), 'LOW');
    assert.equal(S.levelOf(25, cfg), 'MEDIUM');
    assert.equal(S.levelOf(50, cfg), 'HIGH');
    assert.equal(S.levelOf(75, cfg), 'CRITICAL');
    assert.equal(S.actionOf('MEDIUM', cfg), 'confirm');
    assert.equal(S.actionOf('HIGH', cfg), 'otp');
    assert.equal(S.actionOf('CRITICAL', cfg), 'review');
  });

  it('8. the worst history is CRITICAL, capped at 100, and the signals add up to the breakdown', () => {
    const r = score({
      previousOrders: 6,
      customerCancellations: 6,
      cancellationsLast7Days: 6,
      cancellationsLast30Days: 6,
      quickCancellations: 6,
      failedDeliveriesCustomer: 4,
      contactsUnreachable: 6,
      contactsBadNumber: 2,
      ordersWithFailedContact: 3,
      ordersLastHour: 6,
      ordersLastDay: 10,
      openCodOrders: 8,
      phoneValid: false,
      accountAgeDays: 1,
      orderTotal: 50_000,
      distinctPhones30d: 4,
      distinctAddresses30d: 4,
      otpFailures: 5,
    });
    assert.equal(r.riskLevel, 'CRITICAL');
    assert.equal(r.riskScore, 100);
    assert.equal(r.recommendedAction, 'HOLD_FOR_REVIEW');
    for (const [cat, points] of Object.entries(r.breakdown)) {
      const sum = r.signals.filter((s) => s.category === cat).reduce((a, s) => a + s.points, 0);
      assert.ok(Math.abs(sum - points) < 0.5, `${cat}: ${sum} vs ${points}`);
    }
  });

  it('9. weights are configurable and scale each category', () => {
    process.env.COD_RISK_WEIGHT_FAILED_DELIVERY = '10';
    try {
      assert.equal(S.scoreCodRisk({ ...clean, failedDeliveriesCustomer: 5 }, codRiskConfig()).breakdown.failedDelivery, 10);
    } finally {
      delete process.env.COD_RISK_WEIGHT_FAILED_DELIVERY;
    }
  });

  it('10. phones are hashed and masked, never kept as text', () => {
    assert.equal(S.phoneHashOf('+8801712345678'), S.phoneHashOf('01712345678'));
    assert.notEqual(S.phoneHashOf('01712345678'), S.phoneHashOf('01712345679'));
    assert.ok(!S.phoneHashOf('01712345678').includes('1712345678'));
    assert.equal(S.maskPhone('01712345678'), '•••• ••• •78');
    assert.equal(S.isValidPhone('01212345678'), false);
  });
});

// ---------- End to end ----------

let mongod: MongoMemoryServer;
const PASSWORD = 'Str0ng!Passw0rd';
type Who = 'admin' | 'seller' | 'cara' | 'dana';
const tokens = {} as Record<Who, string>;
const ids = {} as Record<Who, string>;
const addresses = {} as Record<Who, string>;
let productId = '';

const call = (method: 'get' | 'post' | 'patch', path: string, who?: Who, body?: object) => {
  const r = request(app)[method](`/api/v1${path}`);
  if (who) r.set('Authorization', `Bearer ${tokens[who]}`);
  return body ? r.send(body) : r;
};
const placeOrder = async (who: Who, quantity = 1) => {
  const res = await call('post', '/orders', who, { items: [{ productId, quantity }], addressId: addresses[who], paymentMethod: 'cod' });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.order as { id: string; orderNumber: string; codVerification: { state: string; onHold: boolean } };
};
const assessmentOf = async (orderId: string) =>
  (await CODRiskAssessment.findOne({ order: orderId }).lean()) as { _id: unknown; riskLevel: string; riskStatus: string; riskScore: number } | null;
/** A history of quick customer cancellations, and parcels refused at the door. */
const badHistory = async (who: Who, { cancellations = 4, refusals = 3 } = {}) => {
  for (let i = 0; i < cancellations; i++) {
    const o = await placeOrder(who);
    const res = await call('post', `/orders/${o.id}/cancel`, who, { reason: 'changed_mind' });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  }
  for (let i = 0; i < refusals; i++) {
    const o = await placeOrder(who);
    // An admin releases any hold the history has built up, so the seller can send it.
    const a = await assessmentOf(o.id);
    if (o.codVerification.onHold && a) await call('patch', `/admin/cod-risk/${a._id}/review`, 'admin', { action: 'approve' });
    for (const status of ['confirmed', 'processing', 'packed', 'shipped']) {
      const res = await call('patch', `/seller/orders/${o.id}/status`, 'seller', { status });
      assert.equal(res.status, 200, JSON.stringify(res.body));
    }
    const failed = await call('patch', `/seller/orders/${o.id}/status`, 'seller', { status: 'delivery_failed', note: 'Refused at the door', failureReason: 'CUSTOMER_REFUSED' });
    assert.equal(failed.status, 200, JSON.stringify(failed.body));
  }
};

before(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri());
  await Promise.all([Order.init(), CODRiskAssessment.init(), CustomerCODRiskProfile.init(), CODContactAttempt.init(), CODPhoneVerification.init(), Notification.init()]);
});

beforeEach(async () => {
  sms.length = 0;
  await Promise.all(
    [Product, Category, User, Order, CODRiskAssessment, CustomerCODRiskProfile, CODContactAttempt, CODPhoneVerification, Notification].map((m) =>
      (m as unknown as { deleteMany: (f: object) => Promise<unknown> }).deleteMany({}),
    ),
  );
  const people: Record<Who, Record<string, unknown>> = {
    admin: { name: 'Cod Admin', role: 'admin' },
    seller: { name: 'Sami Seller', role: 'seller', phone: '01711111111', seller: { shopName: 'Sami Shop', slug: 'sami-shop', businessType: 'individual', status: 'approved', appliedAt: new Date() } },
    cara: { name: 'Cara Customer' },
    dana: { name: 'Dana Customer' },
  };
  for (const [who, extra] of Object.entries(people) as [Who, Record<string, unknown>][]) {
    const u = await User.create({
      email: `cod-${who}@example.com`,
      password: PASSWORD,
      isEmailVerified: true,
      addresses: [{ fullName: `${who} Person`, phone: who === 'dana' ? '01898765432' : '01712345678', street: 'House 1, Road 2', city: 'Dhaka', state: 'Dhaka', postalCode: '1212', country: 'Bangladesh', isDefault: true }],
      ...extra,
    });
    ids[who] = String(u._id);
    addresses[who] = String((u.addresses as unknown as { _id: unknown }[])[0]._id);
    const res = await request(app).post('/api/v1/auth/login').send({ email: `cod-${who}@example.com`, password: PASSWORD });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    tokens[who] = res.body.data.accessToken;
  }
  await Category.create({ slug: 'phones', name: 'Phones', image: 'https://example.com/c.jpg' });
  const p = await Product.create({ title: 'Test Phone', brand: 'Generic', category: 'phones', price: 1200, stock: 500, image: 'https://example.com/p.jpg', seller: ids.seller });
  productId = String(p._id);
});

after(async () => {
  globalThis.fetch = realFetch;
  await mongoose.disconnect();
  await mongod.stop();
});

describe('checkout', () => {
  it('11. a first COD order goes ahead without any step and gets one assessment', async () => {
    const o = await placeOrder('cara');
    assert.equal(o.codVerification.onHold, false);
    assert.equal(o.codVerification.state, 'none');
    const a = await assessmentOf(o.id);
    assert.ok(a);
    assert.equal(a.riskLevel, 'LOW');
    assert.equal(await CODRiskAssessment.countDocuments({ order: o.id }), 1);
    // The customer's order reply carries no score.
    const own = await call('get', `/orders/${o.id}`, 'cara');
    assert.equal(own.body.order.codVerification.state, 'none');
    assert.ok(!JSON.stringify(own.body).includes('riskScore'));
  });

  it('12. a history of cancellations and refused parcels holds the next order for a phone code; sellers must wait', async () => {
    await badHistory('cara');
    const o = await placeOrder('cara');
    const a = await assessmentOf(o.id);
    assert.ok(a && (a.riskLevel === 'HIGH' || a.riskLevel === 'CRITICAL'), JSON.stringify(a));
    assert.equal(o.codVerification.onHold, true);
    const seller = await call('patch', `/seller/orders/${o.id}/status`, 'seller', { status: 'confirmed' });
    assert.equal(seller.status, 409);
    const list = await call('get', `/seller/orders/${o.id}`, 'seller');
    assert.equal(list.body.order.codHold, true);
    assert.deepEqual(list.body.order.nextStatuses, []);
    // The customer can still cancel their own order.
    const cancel = await call('post', `/orders/${o.id}/cancel`, 'cara', { reason: 'changed_mind' });
    assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
  });

  it('13. the checkout preview says what will be asked, never the score', async () => {
    const res = await call('post', '/cod-risk/analyze', 'cara', { addressId: addresses.cara, total: 1200 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.preview.verification, 'none');
    assert.equal(res.body.preview.prepaidAvailable, false);
    assert.equal(res.body.assessment, undefined);
    assert.ok(!JSON.stringify(res.body).includes('riskScore'));
    // Scores from the client are refused.
    assert.equal((await call('post', '/cod-risk/analyze', 'cara', { addressId: addresses.cara, riskScore: 0 })).status, 400);
    // Only admins analyse an order again.
    const o = await placeOrder('cara');
    assert.equal((await call('post', '/cod-risk/analyze', 'cara', { orderId: o.id })).status, 403);
  });
});

describe('phone verification', () => {
  it('14. HIGH: a wrong code counts, the right one releases the order; codes are single use and never returned', async () => {
    process.env.COD_RISK_CRITICAL_THRESHOLD = '100';
    try {
      await badHistory('cara');
      const o = await placeOrder('cara');
      const status = await call('get', `/orders/${o.id}/verification-status`, 'cara');
      assert.equal(status.status, 200);
      assert.equal(status.body.verification.state, 'phone');
      assert.equal(status.body.verification.phone.masked, '•••• ••• •78');
      assert.ok(!JSON.stringify(status.body).match(/score|risk/i));

      const sent = await call('post', `/orders/${o.id}/verification/send-code`, 'cara');
      assert.equal(sent.status, 200, JSON.stringify(sent.body));
      assert.ok(!JSON.stringify(sent.body).match(/\b\d{6}\b/), 'the code is never in the reply');
      const code = sms.at(-1)?.message.match(/\b(\d{6})\b/)?.[1];
      assert.ok(code);
      // Resending at once is refused.
      assert.equal((await call('post', `/orders/${o.id}/verification/send-code`, 'cara')).status, 429);

      const wrong = code === '000000' ? '111111' : '000000';
      const bad = await call('post', `/orders/${o.id}/verification/verify`, 'cara', { code: wrong });
      assert.equal(bad.status, 400);
      assert.equal(bad.body.code, 'OTP_INVALID');

      const good = await call('post', `/orders/${o.id}/verification/verify`, 'cara', { code });
      assert.equal(good.status, 200, JSON.stringify(good.body));
      assert.equal(good.body.verification.state, 'approved');
      assert.equal(good.body.verification.onHold, false);
      assert.equal((await call('post', `/orders/${o.id}/verification/verify`, 'cara', { code })).status, 409);
      assert.equal((await assessmentOf(o.id))?.riskStatus, 'APPROVED');
      assert.equal((await call('patch', `/seller/orders/${o.id}/status`, 'seller', { status: 'confirmed' })).status, 200);
      const row = await CODPhoneVerification.findOne({ order: o.id }).select('+otpHash +phoneHash').lean();
      assert.ok(row && !row.otpHash && row.phoneHash && !String(row.phoneHash).includes('1712345678'));
    } finally {
      delete process.env.COD_RISK_CRITICAL_THRESHOLD;
    }
  });

  it('15. too many wrong codes lock the order and send it to an admin, who is alerted once', async () => {
    process.env.COD_RISK_CRITICAL_THRESHOLD = '100';
    process.env.COD_OTP_MAX_ATTEMPTS = '2';
    try {
      await badHistory('cara');
      const o = await placeOrder('cara');
      await call('post', `/orders/${o.id}/verification/send-code`, 'cara');
      const code = sms.at(-1)?.message.match(/\b(\d{6})\b/)?.[1];
      const wrong = code === '000000' ? '111111' : '000000';
      assert.equal((await call('post', `/orders/${o.id}/verification/verify`, 'cara', { code: wrong })).status, 400);
      const locked = await call('post', `/orders/${o.id}/verification/verify`, 'cara', { code: wrong });
      assert.equal(locked.status, 423);
      assert.equal((await assessmentOf(o.id))?.riskStatus, 'PENDING_REVIEW');
      const order = await call('get', `/orders/${o.id}`, 'cara');
      assert.equal(order.body.order.codVerification.state, 'review');
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(await Notification.countDocuments({ user: ids.admin, key: `cod-alert:otp:${o.id}` }), 1);
    } finally {
      delete process.env.COD_RISK_CRITICAL_THRESHOLD;
      delete process.env.COD_OTP_MAX_ATTEMPTS;
    }
  });

  it('16. someone else’s order answers like a missing one', async () => {
    const o = await placeOrder('cara');
    assert.equal((await call('get', `/orders/${o.id}/verification-status`, 'dana')).status, 404);
    assert.equal((await call('post', `/orders/${o.id}/verification/send-code`, 'dana')).status, 404);
    assert.equal((await call('post', `/orders/${o.id}/verification/verify`, 'dana', { code: '123456' })).status, 404);
  });
});

describe('admin review', () => {
  it('17. admins list, filter and open assessments; customers and sellers can’t', async () => {
    await placeOrder('cara');
    await placeOrder('dana');
    const list = await call('get', '/admin/cod-risk?sort=score_desc&limit=10', 'admin');
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.equal(list.body.total, 2);
    assert.equal(list.body.summary.totalAssessed, 2);
    const one = await call('get', `/admin/cod-risk/${list.body.assessments[0].id}`, 'admin');
    assert.equal(one.status, 200);
    assert.ok(!JSON.stringify(one.body).includes('12345678'), 'never a full phone number');
    assert.equal((await call('get', '/admin/cod-risk', 'cara')).status, 403);
    assert.equal((await call('get', '/admin/cod-risk', 'seller')).status, 403);
    assert.equal((await call('get', `/admin/cod-risk/${new mongoose.Types.ObjectId()}`, 'admin')).status, 404);
  });

  it('18. CRITICAL holds for review; approve releases it and tells the customer, reject cancels the order', async () => {
    process.env.COD_RISK_CRITICAL_THRESHOLD = '40';
    process.env.COD_RISK_HIGH_THRESHOLD = '30';
    try {
      await badHistory('cara');
      await new Promise((r) => setTimeout(r, 100));
      // The holds released while the history was made told Cara too: only this order's counts here.
      await Notification.deleteMany({ user: ids.cara });
      const first = await placeOrder('cara');
      const a1 = await assessmentOf(first.id);
      assert.equal(a1?.riskLevel, 'CRITICAL');
      assert.equal(first.codVerification.state, 'review');
      const approve = await call('patch', `/admin/cod-risk/${a1?._id}/review`, 'admin', { action: 'approve', note: 'Called, confirmed' });
      assert.equal(approve.status, 200, JSON.stringify(approve.body));
      assert.equal(approve.body.details.assessment.riskStatus, 'APPROVED');
      assert.equal((await call('get', `/orders/${first.id}`, 'cara')).body.order.codVerification.onHold, false);
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(await Notification.countDocuments({ user: ids.cara, type: 'cod_order_approved' }), 1);
      // Twice is a conflict, not a second notification.
      assert.equal((await call('patch', `/admin/cod-risk/${a1?._id}/review`, 'admin', { action: 'approve' })).status, 409);
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(await Notification.countDocuments({ user: ids.cara, type: 'cod_order_approved' }), 1);

      const second = await placeOrder('cara');
      const a2 = await assessmentOf(second.id);
      assert.equal((await call('patch', `/admin/cod-risk/${a2?._id}/review`, 'admin', { action: 'reject' })).status, 400, 'a reason is required');
      const reject = await call('patch', `/admin/cod-risk/${a2?._id}/review`, 'admin', { action: 'reject', note: 'Could not confirm' });
      assert.equal(reject.status, 200, JSON.stringify(reject.body));
      const order = (await Order.findById(second.id).lean()) as { status: string } | null;
      assert.equal(order?.status, 'cancelled');
      // Nobody is blacklisted: the next order is assessed like any other.
      const third = await placeOrder('cara');
      assert.ok(await assessmentOf(third.id));
    } finally {
      delete process.env.COD_RISK_CRITICAL_THRESHOLD;
      delete process.env.COD_RISK_HIGH_THRESHOLD;
    }
  });

  it('19. override, false positive and notes are kept in the history; client statuses are refused', async () => {
    const o = await placeOrder('cara');
    const a = await assessmentOf(o.id);
    const id = String(a?._id);
    assert.equal((await call('patch', `/admin/cod-risk/${id}/review`, 'admin', { action: 'approve', riskStatus: 'APPROVED' })).status, 400);
    const override = await call('patch', `/admin/cod-risk/${id}/review`, 'admin', { action: 'override', overrideLevel: 'HIGH', note: 'Known bad address' });
    assert.equal(override.status, 200, JSON.stringify(override.body));
    assert.equal(override.body.details.assessment.riskLevel, 'HIGH');
    assert.equal(override.body.details.assessment.riskStatus, 'VERIFICATION_REQUIRED');
    assert.equal((await call('get', `/orders/${o.id}`, 'cara')).body.order.codVerification.state, 'phone');
    const fp = await call('patch', `/admin/cod-risk/${id}/review`, 'admin', { action: 'false_positive', note: 'Address was fine' });
    assert.equal(fp.status, 200);
    assert.equal(fp.body.details.assessment.riskStatus, 'FALSE_POSITIVE');
    const note = await call('patch', `/admin/cod-risk/${id}/review`, 'admin', { action: 'note', note: 'Checked twice' });
    assert.equal(note.status, 200);
    assert.deepEqual(
      note.body.details.history.map((h: { action: string }) => h.action),
      ['note', 'false_positive', 'override'],
    );
  });

  it('20. contact attempts are logged by admins only and recounted in the profile; reconcile rebuilds it', async () => {
    const o = await placeOrder('cara');
    const body = { orderId: o.id, result: 'NO_ANSWER', channel: 'call' };
    assert.equal((await call('post', '/admin/cod-risk/contact-attempt', 'cara', body)).status, 403);
    const logged = await call('post', '/admin/cod-risk/contact-attempt', 'admin', body);
    assert.equal(logged.status, 201, JSON.stringify(logged.body));
    assert.equal(logged.body.details.contactAttempts.length, 1);
    await call('post', '/admin/cod-risk/contact-attempt', 'admin', { ...body, result: 'SWITCHED_OFF' });
    assert.equal((await call('post', '/admin/cod-risk/contact-attempt', 'admin', { ...body, result: 'MAYBE' })).status, 400);

    const again = await call('post', '/cod-risk/analyze', 'admin', { orderId: o.id });
    assert.equal(again.status, 200, JSON.stringify(again.body));
    assert.ok(again.body.assessment.breakdown.unreachable > 0, 'two failed calls count');
    assert.equal(again.body.assessment.analysisCount, 2);

    await CustomerCODRiskProfile.updateOne({ customer: ids.cara }, { $set: { totalCodOrders: 999 } });
    const rec = await call('post', `/admin/cod-risk/customers/${ids.cara}/reconcile`, 'admin');
    assert.equal(rec.status, 200);
    assert.equal(rec.body.profile.totalCodOrders, 1, 'recounted from the orders: the stray number is gone');
    assert.equal(rec.body.profile.unreachableAttempts, 2);
    assert.equal(rec.body.profile.contactAttempts, 2);
  });

  it('21. courier failures recorded with a reason don’t raise the customer’s risk', async () => {
    for (let i = 0; i < 3; i++) {
      const o = await placeOrder('dana');
      for (const status of ['confirmed', 'processing', 'packed', 'shipped']) await call('patch', `/seller/orders/${o.id}/status`, 'seller', { status });
      const res = await call('patch', `/seller/orders/${o.id}/status`, 'seller', { status: 'delivery_failed', note: 'Van broke down', failureReason: 'COURIER_ISSUE' });
      assert.equal(res.status, 200, JSON.stringify(res.body));
    }
    const next = await placeOrder('dana');
    const a = (await CODRiskAssessment.findOne({ order: next.id }).lean()) as { breakdown: { failedDelivery: number } } | null;
    assert.equal(a?.breakdown.failedDelivery, 0);
  });
});
