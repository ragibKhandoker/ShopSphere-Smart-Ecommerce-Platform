import type { CodRecommendedAction, CodRiskBreakdown, CodRiskLevel, CodRiskSignal, CodRiskStatus, CodSignalCategory } from '@shopsphere/shared';
import { createHmac } from 'node:crypto';
import mongoose from 'mongoose';
import { codRiskConfig, type CodAction, type CodRiskConfig } from '../../config/codRisk.ts';
import CODContactAttempt, { BAD_NUMBER_RESULTS, REACHED_RESULTS, UNREACHABLE_RESULTS } from '../../models/CODContactAttempt.ts';
import CODPhoneVerification from '../../models/CODPhoneVerification.ts';
import CODRiskAssessment from '../../models/CODRiskAssessment.ts';
import Order from '../../models/Order.ts';
import User from '../../models/User.js';
import { otpSecret } from '../../utils/otp.ts';
import { PHONE_RE } from '../../validators/commonValidator.ts';

// Fake COD order risk detection (docs/COD_RISK.md).
//
//   scoreCodRisk()     pure: the signals of one order -> score, level, reasons, what to do. No database.
//   loadRiskSignals()  reads the customer's own history: orders, contact attempts, phone codes, earlier checks.
//   assessCodRisk()    both together, for checkout and for re-analysis.
//
// Six categories, each with a maximum (config weights, 100 together). A fact is counted in one category only:
// cancellations only under cancellation, failed calls only under unreachable, and so on. Nothing on its own decides
// that a customer is a fraudster: one cancellation, one missed call or a shared phone adds little or nothing.

const DAY = 24 * 60 * 60_000;
const HOUR = 60 * 60_000;

/** The default maximum of each category: the points below are written for these and scaled to the configured ones. */
const DEFAULT_MAX: CodRiskBreakdown = { cancellation: 25, unreachable: 20, failedDelivery: 20, frequency: 15, unverifiedPhone: 10, recentBehavior: 10 };

/** Everything the score is computed from. Counts are of the customer's history before this order unless said otherwise. */
export interface CodRiskSignals {
  previousOrders: number;
  deliveredOrders: number;
  /** Orders the customer cancelled themselves (or asked to, and it was accepted). Seller / admin cancellations and returns aren't here. */
  customerCancellations: number;
  cancellationsLast7Days: number;
  cancellationsLast30Days: number;
  /** Cancelled within quickCancelMinutes of ordering. */
  quickCancellations: number;
  /** Failed deliveries because of the customer: unavailable, refused, wrong address. */
  failedDeliveriesCustomer: number;
  /** Courier, weather and other outside causes: never counted against the customer. */
  failedDeliveriesOther: number;
  /** No reason recorded (OTHER, or from before reasons were kept): counted lightly. */
  failedDeliveriesUnknown: number;
  /** Calls that didn't get through: no answer, switched off, unreachable. */
  contactsUnreachable: number;
  /** Invalid or wrong number. */
  contactsBadNumber: number;
  /** Answered, or the customer asked to be called back. */
  contactsReached: number;
  /** Different orders with at least one failed call. */
  ordersWithFailedContact: number;
  /** This one included. */
  ordersLastHour: number;
  ordersLastDay: number;
  /** COD orders not delivered or cancelled yet, without this one. */
  openCodOrders: number;
  phoneValid: boolean;
  /** This delivery phone passed a phone code before. */
  phoneVerifiedBefore: boolean;
  /** An earlier order to this phone was delivered. */
  phoneDeliveredBefore: boolean;
  /** Other accounts that ordered to this phone. */
  sharedPhoneAccounts: number;
  accountAgeDays: number;
  orderTotal: number;
  /** Different delivery phones / addresses in the last 30 days, this order included. */
  distinctPhones30d: number;
  distinctAddresses30d: number;
  /** Wrong phone codes on earlier orders in the history window. */
  otpFailures: number;
}

export interface CodRiskScore {
  riskScore: number;
  riskLevel: CodRiskLevel;
  riskStatus: CodRiskStatus;
  recommendedAction: CodRecommendedAction;
  action: CodAction;
  signals: CodRiskSignal[];
  reasons: string[];
  breakdown: CodRiskBreakdown;
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
const round1 = (n: number) => Math.round(n * 10) / 10;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

type Draft = { code: string; points: number; detail: string };

/** One category: its findings, capped at the default maximum and scaled to the configured one. */
const category = (name: CodSignalCategory, drafts: Draft[], cfg: CodRiskConfig): { points: number; signals: CodRiskSignal[] } => {
  const kept = drafts.filter((d) => d.points > 0);
  const raw = kept.reduce((sum, d) => sum + d.points, 0);
  const capped = Math.min(raw, DEFAULT_MAX[name]);
  const factor = DEFAULT_MAX[name] ? cfg.weights[name] / DEFAULT_MAX[name] : 0;
  const points = round1(capped * factor);
  // Each finding's share of what the category gives, so the signals add up to the category's points.
  const share = raw ? points / raw : 0;
  return { points, signals: kept.map((d) => ({ category: name, code: d.code, points: round1(d.points * share), detail: d.detail })) };
};

const cancellationSignals = (s: CodRiskSignals, cfg: CodRiskConfig): Draft[] => {
  const n = s.customerCancellations;
  // One cancellation is a change of mind, not a pattern.
  if (n < cfg.minCancellations) return [];
  const rate = n / Math.max(s.previousOrders, 1);
  return [
    { code: 'HIGH_CANCELLATION_RATE', points: 15 * clamp((rate - 0.15) / 0.55, 0, 1), detail: `Cancelled ${n} of ${plural(s.previousOrders, 'order')} (${Math.round(rate * 100)} %)` },
    {
      code: 'RECENT_CANCELLATIONS',
      points: Math.min(6, s.cancellationsLast7Days * 2 + Math.max(0, s.cancellationsLast30Days - s.cancellationsLast7Days)),
      detail: `${plural(s.cancellationsLast7Days, 'cancellation')} in 7 days, ${s.cancellationsLast30Days} in 30 days`,
    },
    { code: 'QUICK_CANCELLATIONS', points: Math.min(4, s.quickCancellations * 1.5), detail: `${plural(s.quickCancellations, 'order')} cancelled within ${cfg.quickCancelMinutes} minutes` },
  ];
};

const unreachableSignals = (s: CodRiskSignals, cfg: CodRiskConfig): Draft[] => {
  const failed = s.contactsUnreachable;
  const bad = s.contactsBadNumber;
  const relief = s.contactsReached * 4;
  // A single missed call never counts. A wrong number is worth a little on its own.
  if (failed + bad < cfg.minFailedContacts) {
    return bad ? [{ code: 'WRONG_NUMBER', points: Math.max(0, 6 - relief), detail: `${plural(bad, 'call')} reached an invalid or wrong number` }] : [];
  }
  const drafts: Draft[] = [
    { code: 'UNREACHABLE_PHONE', points: (failed - (cfg.minFailedContacts - 1)) * 4, detail: `${plural(failed, 'call')} not answered or phone switched off` },
    { code: 'WRONG_NUMBER', points: bad * 6, detail: `${plural(bad, 'call')} reached an invalid or wrong number` },
    { code: 'UNREACHABLE_ACROSS_ORDERS', points: s.ordersWithFailedContact >= 2 ? 4 : 0, detail: `Unreachable about ${plural(s.ordersWithFailedContact, 'order')}` },
  ];
  // Calls that got through take points off, starting with the weakest finding.
  let left = relief;
  for (const d of [...drafts].reverse()) {
    const off = Math.min(d.points, left);
    d.points -= off;
    left -= off;
  }
  return drafts;
};

const failedDeliverySignals = (s: CodRiskSignals): Draft[] => {
  const raw = s.failedDeliveriesCustomer * 8 + s.failedDeliveriesUnknown * 3;
  if (!raw) return [];
  // A customer who usually takes their parcels gets the benefit of the doubt.
  const attempts = s.deliveredOrders + s.failedDeliveriesCustomer + s.failedDeliveriesUnknown;
  const successRate = attempts ? s.deliveredOrders / attempts : 0;
  const factor = 1 - 0.5 * successRate;
  return [
    {
      code: 'CUSTOMER_FAILED_DELIVERIES',
      points: s.failedDeliveriesCustomer * 8 * factor,
      detail: `${plural(s.failedDeliveriesCustomer, 'delivery', 'deliveries')} failed because the customer was unavailable, refused it or gave a wrong address`,
    },
    { code: 'UNEXPLAINED_FAILED_DELIVERIES', points: s.failedDeliveriesUnknown * 3 * factor, detail: `${plural(s.failedDeliveriesUnknown, 'delivery', 'deliveries')} failed for another or unrecorded reason` },
  ];
};

const frequencySignals = (s: CodRiskSignals, cfg: CodRiskConfig): Draft[] => [
  { code: 'MANY_ORDERS_PER_HOUR', points: Math.max(0, s.ordersLastHour - cfg.ordersPerHour) * 5, detail: `${plural(s.ordersLastHour, 'order')} in the last hour` },
  { code: 'MANY_ORDERS_PER_DAY', points: Math.max(0, s.ordersLastDay - cfg.ordersPerDay) * 3, detail: `${plural(s.ordersLastDay, 'order')} in the last 24 hours` },
  {
    code: 'MANY_OPEN_COD_ORDERS',
    points: Math.max(0, s.openCodOrders + 1 - cfg.openOrders) * 3,
    detail: `${plural(s.openCodOrders + 1, 'COD order')} open at once`,
  },
];

const phoneSignals = (s: CodRiskSignals, cfg: CodRiskConfig): Draft[] => {
  if (!s.phoneValid) return [{ code: 'INVALID_PHONE', points: 10, detail: 'The delivery phone isn’t a valid mobile number' }];
  if (s.phoneVerifiedBefore || s.phoneDeliveredBefore) return [];
  return [
    {
      code: 'UNVERIFIED_PHONE',
      points: s.deliveredOrders ? 3 : 5,
      detail: s.deliveredOrders ? 'A delivery phone this customer hasn’t used for a delivered order' : 'The delivery phone was never verified or used for a delivered order',
    },
    // Families and offices share phones: this is a hint, never proof.
    {
      code: 'SHARED_PHONE',
      points: s.sharedPhoneAccounts >= cfg.sharedPhoneAccounts ? Math.min(4, s.sharedPhoneAccounts * 1.5) : 0,
      detail: `The same delivery phone is used by ${plural(s.sharedPhoneAccounts, 'other account')}`,
    },
  ];
};

const recentBehaviorSignals = (s: CodRiskSignals, cfg: CodRiskConfig): Draft[] => {
  const isNew = s.accountAgeDays < cfg.newAccountDays;
  return [
    {
      code: 'NEW_ACCOUNT_HIGH_VALUE',
      points: isNew && s.orderTotal >= cfg.highValueAmount ? 5 : 0,
      detail: `A ${Math.max(0, Math.floor(s.accountAgeDays))}-day-old account with a high-value COD order`,
    },
    { code: 'NEW_ACCOUNT_MANY_ORDERS', points: isNew && s.previousOrders >= 2 ? 2 : 0, detail: `${plural(s.previousOrders, 'earlier COD order')} from a new account` },
    { code: 'FREQUENT_PHONE_CHANGES', points: s.distinctPhones30d >= cfg.phoneChanges ? 3 : 0, detail: `${s.distinctPhones30d} different delivery phones in 30 days` },
    { code: 'FREQUENT_ADDRESS_CHANGES', points: s.distinctAddresses30d >= cfg.addressChanges ? 2 : 0, detail: `${s.distinctAddresses30d} different delivery addresses in 30 days` },
    { code: 'EARLIER_OTP_FAILURES', points: s.otpFailures >= 3 ? 2 : 0, detail: `${plural(s.otpFailures, 'wrong phone code')} on earlier orders` },
  ];
};

export const levelOf = (score: number, cfg: CodRiskConfig = codRiskConfig()): CodRiskLevel =>
  score >= cfg.thresholds.critical ? 'CRITICAL' : score >= cfg.thresholds.high ? 'HIGH' : score >= cfg.thresholds.medium ? 'MEDIUM' : 'LOW';

export const actionOf = (level: CodRiskLevel, cfg: CodRiskConfig = codRiskConfig()): CodAction => (level === 'LOW' ? 'allow' : cfg.actions[level]);

const RECOMMENDED: Record<CodAction, CodRecommendedAction> = {
  allow: 'ALLOW',
  confirm: 'ALLOW_WITH_CONFIRMATION',
  otp: 'REQUIRE_PHONE_VERIFICATION',
  review: 'HOLD_FOR_REVIEW',
};
const STATUS_OF: Record<CodAction, CodRiskStatus> = { allow: 'APPROVED', confirm: 'APPROVED', otp: 'VERIFICATION_REQUIRED', review: 'PENDING_REVIEW' };
export const recommendedOf = (action: CodAction) => RECOMMENDED[action];
export const statusOf = (action: CodAction) => STATUS_OF[action];

/** The score of one COD order. Pure: the same signals and settings always give the same result. */
export const scoreCodRisk = (s: CodRiskSignals, cfg: CodRiskConfig = codRiskConfig()): CodRiskScore => {
  const parts = {
    cancellation: category('cancellation', cancellationSignals(s, cfg), cfg),
    unreachable: category('unreachable', unreachableSignals(s, cfg), cfg),
    failedDelivery: category('failedDelivery', failedDeliverySignals(s), cfg),
    frequency: category('frequency', frequencySignals(s, cfg), cfg),
    unverifiedPhone: category('unverifiedPhone', phoneSignals(s, cfg), cfg),
    recentBehavior: category('recentBehavior', recentBehaviorSignals(s, cfg), cfg),
  };
  const breakdown = Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v.points])) as unknown as CodRiskBreakdown;
  const riskScore = clamp(Math.round(Object.values(breakdown).reduce((a, b) => a + b, 0)), 0, 100);
  const riskLevel = levelOf(riskScore, cfg);
  const action = actionOf(riskLevel, cfg);
  const signals = Object.values(parts)
    .flatMap((p) => p.signals)
    .sort((a, b) => b.points - a.points);
  const reasons = signals.filter((sig) => sig.points >= 1).map((sig) => sig.detail);
  if (!reasons.length) reasons.push(s.previousOrders ? 'No unusual COD behaviour in this customer’s history' : 'First COD order: no history yet');
  return { riskScore, riskLevel, riskStatus: statusOf(action), recommendedAction: recommendedOf(action), action, signals, reasons, breakdown };
};

// ---------- Hashes of the phone and address (never stored as text here) ----------

/** The last 10 digits of a Bangladeshi mobile number ("01XXXXXXXXX" without the 0). */
export const phoneDigits = (phone: string) => phone.replace(/\D/g, '').slice(-10);
export const isValidPhone = (phone: string) => PHONE_RE.test(phone.replace(/[\s-]/g, ''));
const keyed = (purpose: string, value: string) => createHmac('sha256', otpSecret()).update(`cod-${purpose}:${value}`).digest('hex');
export const phoneHashOf = (phone: string) => keyed('phone', phoneDigits(phone));
export const addressHashOf = (a: { street: string; city: string; postalCode?: string }) =>
  keyed('address', `${a.street}|${a.city}|${a.postalCode ?? ''}`.toLowerCase().replace(/\s+/g, ' ').trim());
/** "•••• ••• •45" */
export const maskPhone = (phone: string) => {
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 4 ? `•••• ••• •${digits.slice(-2)}` : '••••';
};

// ---------- Reading the history ----------

type Id = mongoose.Types.ObjectId | string;

export interface OrderToAssess {
  /** Missing for a checkout preview: nothing is placed yet. */
  orderId?: Id;
  customerId: Id;
  phone: string;
  address: { street: string; city: string; postalCode?: string };
  total: number;
  /** When it was placed (now for checkout). */
  at?: Date;
}

interface HistoryOrder {
  _id: mongoose.Types.ObjectId;
  createdAt: Date;
  status: string;
  paymentMethod: string;
  fulfillments?: { status: string; statusHistory?: { status: string; failureReason?: string }[] }[];
  cancellations?: { at: Date; role: string; reason: string; requested?: boolean }[];
}

const CUSTOMER_FAILURES = new Set(['CUSTOMER_UNAVAILABLE', 'CUSTOMER_REFUSED', 'WRONG_ADDRESS']);
const OTHER_FAILURES = new Set(['COURIER_ISSUE', 'WEATHER_OR_EXTERNAL_ISSUE']);

/** The customer's own doing: cancelled by them, asked by them and accepted, or cancelled by an admin at their request. */
const byCustomer = (c: { role: string; reason: string; requested?: boolean }) =>
  c.role === 'customer' || Boolean(c.requested) || (c.role === 'admin' && c.reason === 'customer_request');

/** What the history says, as counts. Reads only this customer's own records, through indexed queries. */
export const loadRiskSignals = async (input: OrderToAssess, cfg: CodRiskConfig = codRiskConfig()): Promise<CodRiskSignals> => {
  const now = input.at ?? new Date();
  const since = new Date(now.getTime() - cfg.historyDays * DAY);
  const customer = new mongoose.Types.ObjectId(String(input.customerId));
  const thisOrder = input.orderId ? new mongoose.Types.ObjectId(String(input.orderId)) : null;
  const phoneHash = phoneHashOf(input.phone);
  const addressHash = addressHashOf(input.address);

  const [orders, contacts, codes, earlier, sharedWith, account] = await Promise.all([
    Order.find({ user: customer, createdAt: { $gte: since, $lte: now }, ...(thisOrder && { _id: { $ne: thisOrder } }) })
      .select('createdAt status paymentMethod fulfillments.status fulfillments.statusHistory.status fulfillments.statusHistory.failureReason cancellations.at cancellations.role cancellations.reason cancellations.requested')
      .lean() as unknown as Promise<HistoryOrder[]>,
    CODContactAttempt.find({ customer, at: { $gte: since } }).select('order result').lean(),
    CODPhoneVerification.find({ customer }).select('+phoneHash order verifiedAt totalFailures updatedAt').lean(),
    CODRiskAssessment.find({ customer, createdAt: { $gte: since }, ...(thisOrder && { order: { $ne: thisOrder } }) })
      .select('+phoneHash +addressHash order createdAt')
      .lean(),
    CODRiskAssessment.distinct('customer', { phoneHash, customer: { $ne: customer } }),
    User.findById(customer).select('createdAt').lean() as unknown as Promise<{ createdAt?: Date } | null>,
  ]);

  const cod = orders.filter((o) => o.paymentMethod === 'cod');
  const delivered = new Set<string>();
  let customerCancellations = 0;
  let last7 = 0;
  let last30 = 0;
  let quick = 0;
  let failedCustomer = 0;
  let failedOther = 0;
  let failedUnknown = 0;
  let open = 0;
  for (const o of cod) {
    const parts = o.fulfillments ?? [];
    if (parts.some((p) => p.status === 'delivered' || p.status === 'returned') || o.status === 'delivered') delivered.add(String(o._id));
    if (o.status === 'placed' || o.status === 'shipped') open++;
    // One order counts once, however many of its items were cancelled.
    const mine = (o.cancellations ?? []).filter(byCustomer);
    if (mine.length) {
      const first = mine.reduce((a, b) => (a.at < b.at ? a : b));
      customerCancellations++;
      const age = now.getTime() - first.at.getTime();
      if (age <= 7 * DAY) last7++;
      if (age <= 30 * DAY) last30++;
      if (first.at.getTime() - o.createdAt.getTime() <= cfg.quickCancelMinutes * 60_000) quick++;
    }
    for (const part of parts) {
      for (const e of part.statusHistory ?? []) {
        if (e.status !== 'delivery_failed') continue;
        if (e.failureReason && CUSTOMER_FAILURES.has(e.failureReason)) failedCustomer++;
        else if (e.failureReason && OTHER_FAILURES.has(e.failureReason)) failedOther++;
        else failedUnknown++;
      }
    }
  }

  // Calls about this very order count too: they are what an admin's re-analysis is for.
  const unreachable = contacts.filter((c) => UNREACHABLE_RESULTS.includes(c.result)).length;
  const badNumber = contacts.filter((c) => BAD_NUMBER_RESULTS.includes(c.result)).length;
  const reached = contacts.filter((c) => REACHED_RESULTS.includes(c.result)).length;
  const failedContactOrders = new Set(contacts.filter((c) => UNREACHABLE_RESULTS.includes(c.result)).map((c) => String(c.order)));

  const phoneVerifiedBefore = codes.some((c) => c.verifiedAt && c.phoneHash === phoneHash && (!thisOrder || !c.order.equals(thisOrder)));
  const phoneDeliveredBefore = earlier.some((a) => a.phoneHash === phoneHash && delivered.has(String(a.order)));
  const otpFailures = codes
    .filter((c) => (!thisOrder || !c.order.equals(thisOrder)) && c.updatedAt >= since)
    .reduce((sum, c) => sum + (c.totalFailures ?? 0), 0);

  const monthAgo = now.getTime() - 30 * DAY;
  const recent = earlier.filter((a) => a.createdAt.getTime() >= monthAgo);
  const phones = new Set([phoneHash, ...recent.map((a) => a.phoneHash as string)]);
  const addresses = new Set([addressHash, ...recent.map((a) => a.addressHash as string)]);

  return {
    previousOrders: cod.length,
    deliveredOrders: delivered.size,
    customerCancellations,
    cancellationsLast7Days: last7,
    cancellationsLast30Days: last30,
    quickCancellations: quick,
    failedDeliveriesCustomer: failedCustomer,
    failedDeliveriesOther: failedOther,
    failedDeliveriesUnknown: failedUnknown,
    contactsUnreachable: unreachable,
    contactsBadNumber: badNumber,
    contactsReached: reached,
    ordersWithFailedContact: failedContactOrders.size,
    ordersLastHour: 1 + cod.filter((o) => now.getTime() - o.createdAt.getTime() <= HOUR).length,
    ordersLastDay: 1 + cod.filter((o) => now.getTime() - o.createdAt.getTime() <= DAY).length,
    openCodOrders: open,
    phoneValid: isValidPhone(input.phone),
    phoneVerifiedBefore,
    phoneDeliveredBefore,
    sharedPhoneAccounts: sharedWith.length,
    accountAgeDays: account?.createdAt ? (now.getTime() - new Date(account.createdAt).getTime()) / DAY : 0,
    orderTotal: input.total,
    distinctPhones30d: phones.size,
    distinctAddresses30d: addresses.size,
    otpFailures,
  };
};

export interface CodAssessmentResult extends CodRiskScore {
  customerId: string;
  orderId: string | null;
  input: CodRiskSignals;
  phoneHash: string;
  addressHash: string;
}

/** Loads the signals and scores them. Throws on a database error: the caller decides what that means. */
export const assessCodRisk = async (input: OrderToAssess, cfg: CodRiskConfig = codRiskConfig()): Promise<CodAssessmentResult> => {
  const signals = await loadRiskSignals(input, cfg);
  return {
    ...scoreCodRisk(signals, cfg),
    customerId: String(input.customerId),
    orderId: input.orderId ? String(input.orderId) : null,
    input: signals,
    phoneHash: phoneHashOf(input.phone),
    addressHash: addressHashOf(input.address),
  };
};
