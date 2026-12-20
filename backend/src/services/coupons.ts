import { randomInt } from 'node:crypto';
import type { ApiErrorCode, AppliedCoupon, Coupon as CouponContract, CouponState, ReferralReward, WelcomeCouponSettings } from '@shopsphere/shared';
import type mongoose from 'mongoose';
import {
  WELCOME_CODE_PREFIX,
  WELCOME_COUPON_DEFAULTS,
  WELCOME_USAGE_LIMIT,
} from '../config/couponConfig.ts';
import { REFERRAL_CODE_PREFIXES, REFERRAL_USAGE_LIMIT } from '../config/referralConfig.ts';
import Coupon from '../models/Coupon.ts';
import CouponSettings, { WELCOME_SETTINGS_ID } from '../models/CouponSettings.ts';
import Order from '../models/Order.ts';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { shippingFeeFor, sumOf } from './orderTotals.ts';
import { checkPromo, isSelective, redeemPromo, releasePromo, type PromoDoc } from './promoCodes.ts';

// Coupons: handing out welcome and referral coupons, and checking and using up every kind. What only promo codes have
// is in promoCodes.ts.
//
// A coupon is used at the moment an order is placed with it (typing it in at checkout changes nothing),
// and becomes free again when that order is cancelled. It keeps its original end date.

type Id = mongoose.Types.ObjectId | string;

export interface CouponDoc {
  _id: mongoose.Types.ObjectId;
  code: string;
  user: mongoose.Types.ObjectId;
  category: 'welcome' | 'referral';
  referral?: mongoose.Types.ObjectId;
  referralRole?: 'referrer' | 'friend';
  type: 'percentage' | 'fixed';
  value: number;
  maxDiscount?: number;
  minPurchase: number;
  expiresAt: Date;
  status: 'active' | 'disabled';
  usageLimit: number;
  usedCount: number;
  redeemedAt?: Date;
  redeemedOrder?: mongoose.Types.ObjectId;
  redeemedDiscount?: number;
  createdAt: Date;
}

const taka = (n: number) => `৳${n.toLocaleString('en-IN')}`;

// ---------- Rules ----------

/** The rules for new welcome coupons: what an admin saved, or the defaults. */
export const getWelcomeRules = async (): Promise<WelcomeCouponSettings> => {
  const saved = (await CouponSettings.findById(WELCOME_SETTINGS_ID).lean()) as Partial<WelcomeCouponSettings> | null;
  const { enabled, discountPercent, maxDiscount, minPurchase, validityDays } = { ...WELCOME_COUPON_DEFAULTS, ...saved };
  return { enabled, discountPercent, maxDiscount, minPurchase, validityDays };
};

export const saveWelcomeRules = async (rules: WelcomeCouponSettings, adminId: string) => {
  await CouponSettings.updateOne({ _id: WELCOME_SETTINGS_ID }, { $set: { ...rules, updatedBy: adminId } }, { upsert: true });
  return getWelcomeRules();
};

// ---------- Handing out ----------

// No 0/O or 1/I/L: the code may be typed in by hand. 31^8 codes, picked by the OS's secure generator.
export const CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const newCode = (prefix: string) => prefix + Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

const DAY_MS = 86_400_000;
const DHAKA_MS = 6 * 3_600_000;
/** The last moment of the day in Bangladesh, `days` days from now: "valid until 12 January" includes the 12th. */
const endOfDay = (now: Date, days: number) =>
  new Date((Math.floor((now.getTime() + DHAKA_MS) / DAY_MS) + days + 1) * DAY_MS - DHAKA_MS - 1);

const welcomeCouponOf = (userId: Id) => Coupon.findOne({ user: userId, category: 'welcome' }).lean<CouponDoc>();

/**
 * Gives a new member their welcome coupon. Calling it again returns the same coupon.
 * Null while welcome coupons are switched off.
 */
export const issueWelcomeCoupon = async (userId: Id): Promise<CouponDoc | null> => {
  const existing = await welcomeCouponOf(userId);
  if (existing) return existing;
  const rules = await getWelcomeRules();
  if (!rules.enabled) return null;

  for (let attempt = 0; ; attempt++) {
    try {
      const coupon = await Coupon.create({
        code: newCode(WELCOME_CODE_PREFIX),
        user: userId,
        category: 'welcome',
        type: 'percentage',
        value: rules.discountPercent,
        maxDiscount: rules.maxDiscount,
        minPurchase: rules.minPurchase,
        expiresAt: endOfDay(new Date(), rules.validityDays),
        usageLimit: WELCOME_USAGE_LIMIT,
      });
      return coupon.toObject() as unknown as CouponDoc;
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err;
      // Either another request just gave this member their coupon, or the random code is taken.
      const other = await welcomeCouponOf(userId);
      if (other) return other;
      if (attempt >= 4) throw err;
    }
  }
};

interface ReferralCouponFor {
  userId: Id;
  referralId: Id;
  role: 'referrer' | 'friend';
  reward: ReferralReward;
  validityDays: number;
}

/** One side's coupon of a referral. Calling it again returns the same coupon. */
export const issueReferralCoupon = async ({ userId, referralId, role, reward, validityDays }: ReferralCouponFor): Promise<CouponDoc> => {
  const given = () => Coupon.findOne({ category: 'referral', referral: referralId, referralRole: role }).lean<CouponDoc>();
  const existing = await given();
  if (existing) return existing;
  for (let attempt = 0; ; attempt++) {
    try {
      const coupon = await Coupon.create({
        code: newCode(REFERRAL_CODE_PREFIXES[role]),
        user: userId,
        category: 'referral',
        referral: referralId,
        referralRole: role,
        type: reward.type,
        value: reward.value,
        ...(reward.maxDiscount && { maxDiscount: reward.maxDiscount }),
        minPurchase: reward.minPurchase,
        expiresAt: endOfDay(new Date(), validityDays),
        usageLimit: REFERRAL_USAGE_LIMIT,
      });
      return coupon.toObject() as unknown as CouponDoc;
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err;
      // As above: given a moment ago, or the code is taken.
      const other = await given();
      if (other) return other;
      if (attempt >= 4) throw err;
    }
  }
};

// ---------- What the customer sees ----------

export const couponState = (c: CouponDoc, now = new Date()): CouponState => {
  if (c.usedCount >= c.usageLimit) return 'used';
  if (c.status !== 'active') return 'disabled';
  return c.expiresAt <= now ? 'expired' : 'active';
};

const describe = (c: CouponDoc | PromoDoc) =>
  (c.type === 'free_shipping' ? 'Free delivery' : `${c.type === 'percentage' ? `${c.value}%` : taka(c.value)} off`) +
  (c.category === 'promo' ? (isSelective(c) ? `${c.type === 'free_shipping' ? ' for' : ''} selected products` : '') : ' one order') +
  (c.minPurchase ? `${c.category === 'promo' ? ' with an order' : ''} of ${taka(c.minPurchase)} or more` : '') +
  (c.type === 'percentage' && c.maxDiscount ? `, up to ${taka(c.maxDiscount)}.` : '.');

/** A coupon as its owner gets it from the API. */
export const couponView = (c: CouponDoc): BeforeJson<CouponContract> => ({
  id: String(c._id),
  code: c.code,
  category: c.category,
  referralRole: c.referralRole ?? null,
  description: describe(c),
  type: c.type,
  value: c.value,
  maxDiscount: c.maxDiscount ?? null,
  minPurchase: c.minPurchase,
  expiresAt: c.expiresAt,
  state: couponState(c),
  usageLimit: c.usageLimit,
  usedCount: c.usedCount,
  redeemedAt: c.redeemedAt ?? null,
  redeemedOrderId: c.redeemedOrder ? String(c.redeemedOrder) : null,
  redeemedDiscount: c.redeemedDiscount ?? null,
  createdAt: c.createdAt,
});

// ---------- Checking ----------

/** What a cart costs, with the prices from the database. */
export interface CartLineValue {
  productId: string;
  categoryId: string | null;
  sellerId: string | null;
  amount: number;
}

type Terms = Pick<CouponDoc, 'value'> & { type: CouponDoc['type'] | 'free_shipping'; maxDiscount?: number | null };

/** Whole taka, never more than the limit or than the products themselves. */
export const couponDiscount = (c: Terms, itemsTotal: number) => {
  if (c.type === 'free_shipping') return 0;
  return Math.min(c.type === 'percentage' ? Math.round((itemsTotal * c.value) / 100) : c.value, c.maxDiscount ?? Infinity, itemsTotal);
};

export interface CouponProblem {
  status: number;
  code: ApiErrorCode;
  message: string;
}

const ALREADY_USED: CouponProblem = { status: 409, code: 'COUPON_USED', message: 'You have already used this coupon.' };

const personalProblem = (c: CouponDoc, userId: Id): CouponProblem | null => {
  if (String(c.user) !== String(userId)) {
    return { status: 403, code: 'COUPON_NOT_YOURS', message: 'This coupon is not assigned to your account.' };
  }
  const state = couponState(c);
  if (state === 'used') return ALREADY_USED;
  if (state === 'disabled') return { status: 409, code: 'COUPON_DISABLED', message: 'This coupon is not active.' };
  if (state === 'expired') return { status: 409, code: 'COUPON_EXPIRED', message: 'This coupon has expired.' };
  return null;
};

/**
 * Gives the coupon back when its order is cancelled or couldn't be saved. Safe to repeat.
 */
export const releaseCoupon = async (code: string, orderId: Id, session?: mongoose.ClientSession) => {
  const { modifiedCount } = await Coupon.updateOne(
    { code, redeemedOrder: orderId, usedCount: { $gt: 0 } },
    { $inc: { usedCount: -1 }, $unset: { redeemedAt: 1, redeemedOrder: 1, redeemedDiscount: 1 } },
    { session },
  );
  if (!modifiedCount) await releasePromo(orderId, session);
};

const ORPHAN_MS = 2 * 60_000;

/**
 * Frees a used coupon whose order was cancelled or never got saved, in case the server stopped
 * halfway through that. Returns the coupon as it is afterwards.
 */
const settle = async (c: CouponDoc): Promise<CouponDoc> => {
  if (!c.redeemedOrder) return c;
  const order = await Order.findById(c.redeemedOrder).select('status').lean();
  const orphan = order ? order.status === 'cancelled' : Date.now() - (c.redeemedAt?.getTime() ?? 0) > ORPHAN_MS;
  if (!orphan) return c;
  await releaseCoupon(c.code, c.redeemedOrder);
  return (await Coupon.findById(c._id).lean<CouponDoc>()) ?? c;
};

/** Every coupon of one customer, newest first. */
export const couponsOf = async (userId: Id) => {
  const coupons = await Coupon.find({ user: userId }).sort({ createdAt: -1 }).lean<CouponDoc[]>();
  return Promise.all(coupons.map(settle));
};

interface Accepted {
  problem: null;
  coupon: CouponDoc | PromoDoc;
  /** Off the products. */
  discount: number;
  /** Off the delivery. */
  shippingDiscount: number;
  /** Ids of the products it takes something off. */
  covered: Set<string>;
  /** What those cost. */
  eligibleSubtotal: number;
}
export type CouponCheck = { problem: CouponProblem } | Accepted;

/** What the customer is told about the coupon they use. */
export const appliedCoupon = ({ coupon }: Accepted): AppliedCoupon => ({ code: coupon.code, type: coupon.type, description: describe(coupon) });

/** What the order keeps of it, so that changing the coupon later doesn't change what the order says. */
export const couponSnapshot = ({ coupon, eligibleSubtotal }: Accepted) => ({
  couponId: coupon._id,
  type: coupon.type,
  value: coupon.value,
  maxDiscount: coupon.maxDiscount ?? null,
  eligibleSubtotal,
});

/** May this customer use this code for these products? Doesn't use it up. */
export const checkCoupon = async (code: string, userId: Id, lines: CartLineValue[], session?: mongoose.ClientSession): Promise<CouponCheck> => {
  let coupon = await Coupon.findOne({ code }).session(session ?? null).lean<CouponDoc | PromoDoc>();
  if (!coupon) return { problem: { status: 404, code: 'COUPON_INVALID', message: 'Invalid coupon code.' } };

  let covered = lines;
  if (coupon.category === 'promo') {
    const check = await checkPromo(coupon, userId, lines, session);
    if (check.problem) return check;
    covered = check.covered;
  } else {
    if (String(coupon.user) === String(userId)) coupon = await settle(coupon);
    const problem = personalProblem(coupon, userId);
    if (problem) return { problem };
  }

  const itemsTotal = sumOf(lines);
  if (itemsTotal < coupon.minPurchase) {
    return { problem: { status: 409, code: 'COUPON_MIN_PURCHASE', message: `Minimum purchase amount of ${taka(coupon.minPurchase)} is required.` } };
  }
  const shippingDiscount = coupon.type === 'free_shipping' ? shippingFeeFor(itemsTotal) : 0;
  if (coupon.type === 'free_shipping' && !shippingDiscount) {
    return { problem: { status: 409, code: 'COUPON_NOT_APPLICABLE', message: 'Delivery is already free for this order, so you don’t need this coupon.' } };
  }
  const eligibleSubtotal = sumOf(covered);
  return {
    problem: null,
    coupon,
    discount: couponDiscount(coupon, eligibleSubtotal),
    shippingDiscount,
    covered: new Set(covered.map((l) => l.productId)),
    eligibleSubtotal,
  };
};

// ---------- Using up ----------

/**
 * Uses the coupon for an order that is about to be saved. Of several orders placed at the same
 * moment no more get it than its limits allow: those are checked again inside the atomic updates.
 */
export const redeemCoupon = async (code: string, userId: Id, lines: CartLineValue[], orderId: Id, session?: mongoose.ClientSession): Promise<CouponCheck> => {
  const check = await checkCoupon(code, userId, lines, session);
  if (check.problem) return check;
  const { coupon, discount, shippingDiscount } = check;
  if (coupon.category === 'promo') {
    const problem = await redeemPromo(coupon, userId, orderId, discount + shippingDiscount, session);
    return problem ? { problem } : check;
  }
  const now = new Date();
  const { modifiedCount } = await Coupon.updateOne(
    {
      _id: coupon._id,
      user: userId,
      status: 'active',
      expiresAt: { $gt: now },
      usedCount: { $lt: coupon.usageLimit },
    },
    { $inc: { usedCount: 1 }, $set: { redeemedAt: now, redeemedOrder: orderId, redeemedDiscount: discount } },
    { session },
  );
  return modifiedCount ? check : { problem: ALREADY_USED };
};
