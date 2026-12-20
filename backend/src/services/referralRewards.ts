import type { ReferralFlag, ReferralQualifyingStatus } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { EXPIRY_REMINDER_DAYS, MANY_SIGNUPS } from '../config/referralConfig.ts';
import Coupon from '../models/Coupon.ts';
import Order from '../models/Order.ts';
import Referral, { type ReferralDoc } from '../models/Referral.ts';
import User from '../models/User.js';
import UserDevice from '../models/UserDevice.ts';
import { DAY_MS } from '../utils/days.ts';
import { couponExpiringNotice, friendJoinedNotice, referralRewardNotice, referralWelcomeNotice } from '../views/notifications/index.ts';
import { issueReferralCoupon, type CouponDoc } from './coupons.ts';
import { tell } from './noticeDelivery.ts';
import { getReferralSettings } from './referralSettings.ts';
import { referralCodeOf } from './referrals.ts';

// What happens to a referral once the friend signs up and orders (docs/REFERRALS.md).
//
//   joinReferral()      the friend has an account: their coupon, and the referrer hears about it
//   reviewReferral()    something happened to one of the friend's orders: looks at all of them as they are now
//   cancelReferral()    ends it and takes back the coupons that weren't used
//   sweepReferrals()    finishes what a restart interrupted, and does what happens by the clock
//
// All of them can run again, and at the same moment, without doing anything twice: a referral only moves
// along from the status that was read, a coupon is unique per referral and side, and so is every notice.

type Id = mongoose.Types.ObjectId | string;
const isDuplicate = (err: unknown) => (err as { code?: number }).code === 11000;

// ---------- Things for an admin to look at ----------

/** The number without its country code, however it was typed. */
const digits = (phone: unknown) => (typeof phone === 'string' ? phone.replace(/\D/g, '').slice(-10) : '');

const phonesOf = async (userId: Id) => {
  const user = (await User.findById(userId).select('phone addresses.phone').lean()) as { phone?: string; addresses?: { phone?: string }[] } | null;
  return new Set([user?.phone, ...(user?.addresses ?? []).map((a) => a.phone)].map(digits).filter(Boolean));
};

/** None of this stops the referral: a family shares its connection, and often a phone. */
const flag = async (id: Id, flags: ReferralFlag[]) => {
  if (flags.length) await Referral.updateOne({ _id: id }, { $addToSet: { flags: { $each: flags } }, $set: { suspicious: true } });
};

const signUpFlags = async (r: ReferralDoc, phone: unknown, ip: string | undefined) => {
  const [phones, sameNetwork, today] = await Promise.all([
    phonesOf(r.referrerId),
    ip ? UserDevice.exists({ user: r.referrerId, ip }) : null,
    Referral.countDocuments({ referrerId: r.referrerId, registeredAt: { $gt: new Date(Date.now() - DAY_MS) } }),
  ]);
  const flags: ReferralFlag[] = [];
  if (phones.has(digits(phone))) flags.push('same_phone');
  if (sameNetwork) flags.push('same_network');
  if (today > MANY_SIGNUPS) flags.push('many_signups');
  return flags;
};

// ---------- The friend signed up ----------

/** The new account. `referredBy` was set when it was created, after the server had checked the code. */
export interface Newcomer {
  _id: unknown;
  email?: unknown;
  phone?: unknown;
  referredBy?: unknown;
}

const recordOf = async (user: Newcomer): Promise<ReferralDoc> => {
  const referredUserId = String(user._id);
  const known = async () => (await Referral.findOne({ referredUserId }).lean()) as unknown as ReferralDoc | null;
  const existing = await known();
  if (existing) return existing;

  const pair = { referrerId: String(user.referredBy), referredEmail: String(user.email) };
  const joined = { referredUserId, referralStatus: 'registered' as const, registeredAt: new Date() };
  const referralCode = await referralCodeOf(pair.referrerId);
  const create = async (open: boolean) =>
    (await Referral.create({ ...pair, ...joined, referralCode, source: 'link', ...(open && { open }) })).toObject() as unknown as ReferralDoc;
  try {
    // They were invited by email, or got the link in another way.
    const invited = await Referral.findOneAndUpdate({ ...pair, open: true, referralStatus: 'invited' }, { $set: joined }, { returnDocument: 'after' }).lean();
    return (invited as unknown as ReferralDoc | null) ?? (await create(true));
  } catch (err) {
    if (!isDuplicate(err)) throw err;
    return (await known()) ?? create(false);
  }
};

/**
 * Records the referral of a new account and gives the friend their coupon. Never throws: the account exists
 * already. What isn't finished is tried again by the sweep (User.referralPending). null: nobody referred them.
 */
export const joinReferral = async (user: Newcomer, ip?: string): Promise<CouponDoc | null> => {
  if (!user.referredBy) return null;
  try {
    const { friendReward, couponValidityDays, minQualifyingPurchase } = await getReferralSettings();
    const r = await recordOf(user);
    if (r.referralStatus === 'cancelled') {
      // Stopped by an admin before this was finished.
      await User.updateOne({ _id: String(user._id) }, { $unset: { referralPending: 1 } }, { timestamps: false });
      return null;
    }
    const coupon = await issueReferralCoupon({ userId: String(user._id), referralId: r._id, role: 'friend', reward: friendReward, validityDays: couponValidityDays });
    await Referral.updateOne({ _id: r._id }, { $set: { friendRewardCouponId: coupon._id } });
    await flag(r._id, await signUpFlags(r, user.phone, ip));
    const told = await Promise.all([
      tell(user._id, `referral:${r._id}:welcome`, referralWelcomeNotice(coupon)),
      tell(r.referrerId, `referral:${r._id}:joined`, friendJoinedNotice(minQualifyingPurchase)),
    ]);
    if (told.every(Boolean)) await User.updateOne({ _id: String(user._id) }, { $unset: { referralPending: 1 } }, { timestamps: false });
    return coupon;
  } catch (err) {
    console.error('[referrals] sign-up not finished, will be tried again:', (err as Error).message);
    return null;
  }
};

// ---------- The friend's orders ----------

interface FriendOrder {
  _id: mongoose.Types.ObjectId;
  status: ReferralQualifyingStatus | 'cancelled';
  paymentStatus: string;
  items: { price: number; quantity: number; cancelledQuantity?: number; seller?: mongoose.Types.ObjectId }[];
  fulfillments?: { seller?: mongoose.Types.ObjectId; status: string }[];
  shippingAddress?: { phone?: string };
}
const ORDER_FIELDS = 'status paymentStatus items fulfillments shippingAddress.phone';
const REACHED: Record<FriendOrder['status'], number> = { cancelled: -1, placed: 0, shipped: 1, delivered: 2 };

/** What the products cost that weren't cancelled or sent back, before any discount and without delivery. */
const valueOf = ({ items, fulfillments = [] }: FriendOrder) => {
  const key = (seller: unknown) => String(seller ?? '');
  const gone = new Set(fulfillments.filter((f) => f.status === 'cancelled' || f.status === 'returned').map((f) => key(f.seller)));
  return items.reduce((sum, i) => (gone.has(key(i.seller)) ? sum : sum + i.price * (i.quantity - (i.cancelledQuantity ?? 0))), 0);
};

/** Could still count: not cancelled, not refunded, and worth enough. */
const counts = (o: FriendOrder, min: number) => o.status !== 'cancelled' && ['pending', 'paid'].includes(o.paymentStatus) && valueOf(o) > 0 && valueOf(o) >= min;
const qualifies = (o: FriendOrder, min: number, status: ReferralQualifyingStatus) => counts(o, min) && o.paymentStatus === 'paid' && REACHED[o.status] >= REACHED[status];

/** Creates the referrer's coupon for a completed referral, tells them, and notes that it is done. */
const giveReward = async (r: ReferralDoc) => {
  const still = { _id: r._id, referralStatus: 'completed' as const, rewardStatus: 'pending' as const };
  if (!(await User.exists({ _id: r.referrerId, isActive: { $ne: false }, deletedAt: null }))) {
    await Referral.updateOne(still, { $set: { rewardStatus: 'withheld' } });
    return;
  }
  const { referrerReward, couponValidityDays } = await getReferralSettings();
  const coupon = await issueReferralCoupon({ userId: r.referrerId, referralId: r._id, role: 'referrer', reward: referrerReward, validityDays: couponValidityDays });
  const { matchedCount } = await Referral.updateOne(still, { $set: { referrerRewardCouponId: coupon._id } });
  if (!matchedCount) {
    // Cancelled while the coupon was being made.
    if (await Referral.exists({ _id: r._id, referralStatus: 'cancelled' })) await takeBack(r._id, ['referrer']);
    return;
  }
  if (!(await tell(r.referrerId, `referral:${r._id}:reward`, referralRewardNotice(coupon)))) throw new Error('the referrer could not be told');
  await Referral.updateOne(still, { $set: { rewardStatus: 'issued' } });
};

const MAX_TRIES = 5;

/**
 * Looks at the friend's orders as they are now and moves their referral along, or back. Called after every
 * change of an order (services/orderNotifications.ts). Never throws; false: it has to be tried again.
 */
export const reviewReferral = async (friendId: Id): Promise<boolean> => {
  try {
    for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
      const r = (await Referral.findOne({ referredUserId: friendId }).lean()) as unknown as ReferralDoc | null;
      if (!r || r.referralStatus === 'cancelled') return true;

      if (r.referralStatus === 'completed') {
        if (r.rewardStatus === 'pending') await giveReward(r);
        const order = (await Order.findById(r.qualifyingOrderId).select(ORDER_FIELDS).lean()) as unknown as FriendOrder | null;
        // Cancelled or refunded since, or not enough of it is left.
        if (order && !counts(order, r.qualifyingMin ?? 0)) await cancelReferral(r._id, 'order_refunded');
        return true;
      }

      const { minQualifyingPurchase: min, qualifyingStatus } = await getReferralSettings();
      const orders = (await Order.find({ user: friendId, createdAt: { $gte: r.registeredAt } }).sort({ createdAt: 1 }).select(ORDER_FIELDS).lean()) as unknown as FriendOrder[];
      const asItWas = { _id: r._id, referralStatus: r.referralStatus, qualifyingOrderId: r.qualifyingOrderId ?? null };

      const done = orders.find((o) => qualifies(o, min, qualifyingStatus));
      if (done) {
        const { modifiedCount } = await Referral.updateOne(asItWas, {
          $set: { referralStatus: 'completed', qualifyingOrderId: done._id, qualifyingMin: min, completedAt: new Date(), rewardStatus: 'pending' },
        });
        if (modifiedCount && (await phonesOf(r.referrerId)).has(digits(done.shippingAddress?.phone))) await flag(r._id, ['same_phone']);
        // The reward follows in the next round, whoever completed it.
        continue;
      }
      const open = orders.find((o) => counts(o, min));
      if (String(open?._id ?? '') === String(r.qualifyingOrderId ?? '')) return true;
      const { modifiedCount } = await Referral.updateOne(
        asItWas,
        open ? { $set: { referralStatus: 'pending_purchase', qualifyingOrderId: open._id } } : { $set: { referralStatus: 'registered' }, $unset: { qualifyingOrderId: 1 } },
      );
      if (modifiedCount) return true;
    }
    return false;
  } catch (err) {
    console.error('[referrals] order not reviewed, will be tried again:', (err as Error).message);
    return false;
  }
};

// ---------- Ending it ----------

/** Switches coupons off, the referrer's first in `roles`. Says whether that one existed and had been used. */
const takeBack = async (referralId: Id, roles: ('referrer' | 'friend')[]) => {
  const [mine] = await Promise.all(
    roles.map((referralRole) => Coupon.findOneAndUpdate({ category: 'referral', referral: referralId, referralRole }, { $set: { status: 'disabled' } }).lean<CouponDoc>()),
  );
  return { given: Boolean(mine), used: Boolean(mine && mine.usedCount > 0) };
};

/** The second half of cancelReferral: also run by the sweep. */
const finishCancel = async (r: Pick<ReferralDoc, '_id' | 'cancelReason'>) => {
  // The friend did join: their coupon is only taken when an admin stops the referral.
  const { given, used } = await takeBack(r._id, r.cancelReason === 'admin' ? ['referrer', 'friend'] : ['referrer']);
  await Referral.updateOne({ _id: r._id, rewardStatus: 'revoking' }, { $set: { rewardStatus: used ? 'spent' : given ? 'revoked' : 'none' } });
  if (used && r.cancelReason === 'order_refunded') await flag(r._id, ['reward_spent']);
};

/** Ends a referral for good. A coupon that was used can't be taken back; admins see that. false: it had ended before. */
export const cancelReferral = async (id: Id, cancelReason: NonNullable<ReferralDoc['cancelReason']>, extra: Record<string, unknown> = {}) => {
  const r = (await Referral.findOneAndUpdate(
    { _id: id, referralStatus: { $nin: ['cancelled', 'expired'] } },
    { $set: { ...extra, referralStatus: 'cancelled', cancelReason, cancelledAt: new Date(), rewardStatus: 'revoking' }, $unset: { open: 1 } },
    { returnDocument: 'after' },
  ).lean()) as unknown as ReferralDoc | null;
  if (r) await finishCancel(r);
  return Boolean(r);
};

/** An account is being deleted: what was still open ends, and no address stays in its referrals. */
export const forgetReferralsOf = async (userId: Id, email: string) => {
  const theirs = { $or: [{ referrerId: userId }, { referredUserId: userId }, { referredEmail: email }] };
  const open = await Referral.find({ ...theirs, referralStatus: { $in: ['invited', 'registered', 'pending_purchase'] } }).select('_id').lean();
  for (const { _id } of open) await cancelReferral(_id, 'account_closed');
  const { modifiedCount } = await Referral.updateMany({ ...theirs, referredEmail: { $exists: true } }, { $unset: { referredEmail: 1, open: 1 } });
  return modifiedCount;
};

// ---------- By the clock ----------

const GRACE_MS = 60_000;

const remindAboutCoupons = async (now: Date) => {
  const due = await Coupon.find({
    category: 'referral',
    status: 'active',
    usedCount: 0,
    remindedAt: null,
    expiresAt: { $gt: now, $lte: new Date(now.getTime() + EXPIRY_REMINDER_DAYS * DAY_MS) },
    // Given out only a moment ago: they have just heard about it.
    createdAt: { $lt: new Date(now.getTime() - DAY_MS) },
  })
    .limit(100)
    .lean<CouponDoc[]>();
  for (const c of due) {
    if (await tell(c.user, `coupon:${c._id}:expiring`, couponExpiringNotice(c))) await Coupon.updateOne({ _id: c._id }, { $set: { remindedAt: now } });
  }
};

/** Every half minute, along with the emails. Each query has an index that holds only the few rows it is about. */
export const sweepReferrals = async (now = new Date()) => {
  const before = new Date(now.getTime() - GRACE_MS);
  await Referral.updateMany({ referralStatus: 'invited', expiresAt: { $lte: now } }, { $set: { referralStatus: 'expired' }, $unset: { open: 1 } });
  const users = await User.find({ referralPending: true, createdAt: { $lt: before } }).select('+referredBy email phone').limit(50).lean();
  for (const user of users) await joinReferral(user as unknown as Newcomer);
  const unfinished = (await Referral.find({ rewardStatus: { $in: ['pending', 'revoking'] }, updatedAt: { $lt: before } }).limit(50).lean()) as unknown as ReferralDoc[];
  for (const r of unfinished) await (r.rewardStatus === 'pending' ? reviewReferral(r.referredUserId!) : finishCancel(r));
  await remindAboutCoupons(now);
};
