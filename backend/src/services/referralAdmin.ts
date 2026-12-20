import type { AdminReferral, AdminReferralFilter, AdminReferralStats } from '@shopsphere/shared';
import mongoose from 'mongoose';
import Coupon from '../models/Coupon.ts';
import Referral, { ADMIN_REFERRAL_FILTERS, type ReferralDoc } from '../models/Referral.ts';
import User from '../models/User.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { couponState, type CouponDoc } from './coupons.ts';
import { escapeRegex } from './productListing.ts';
import { cancelReferral } from './referralRewards.ts';
import { countReferrals, noteOf, statusFilter, statusNow } from './referrals.ts';

// The referrals of all customers, for admins (/admin/referrals).

type Person = { _id: mongoose.Types.ObjectId; name: string; email: string; deletedAt?: Date | null };
type Row = Omit<ReferralDoc, 'referrerId' | 'referredUserId' | 'qualifyingOrderId' | 'referrerRewardCouponId' | 'friendRewardCouponId'> & {
  referrerId: Person | null;
  referredUserId?: Person | null;
  qualifyingOrderId?: { _id: mongoose.Types.ObjectId; orderNumber: string } | null;
  referrerRewardCouponId?: CouponDoc | null;
  friendRewardCouponId?: CouponDoc | null;
};

const coupon = (c?: CouponDoc | null) => (c ? { code: c.code, state: couponState(c) } : null);
const present = (p?: Person | null) => (p && !p.deletedAt ? p : null);

const view = (r: Row): BeforeJson<AdminReferral> => {
  const [referrer, friend] = [present(r.referrerId), present(r.referredUserId)];
  return {
    id: String(r._id),
    referrer: referrer && { id: String(referrer._id), name: referrer.name, email: referrer.email },
    friend: friend && { id: String(friend._id), name: friend.name },
    email: r.referredEmail ?? null,
    code: r.referralCode,
    source: r.source,
    status: statusNow(r),
    invitedAt: r.invitationSentAt ?? null,
    registeredAt: r.registeredAt ?? null,
    completedAt: r.completedAt ?? null,
    expiresAt: r.expiresAt ?? null,
    order: r.qualifyingOrderId ? { id: String(r.qualifyingOrderId._id), orderNumber: r.qualifyingOrderId.orderNumber } : null,
    referrerCoupon: coupon(r.referrerRewardCouponId),
    friendCoupon: coupon(r.friendRewardCouponId),
    flags: r.flags,
    suspicious: r.suspicious,
    note: r.reviewNote || noteOf(r),
    createdAt: r.createdAt,
  };
};

const PEOPLE = 'name email deletedAt';
const read = (filter: Record<string, unknown>) =>
  Referral.find(filter).populate([
    { path: 'referrerId', select: PEOPLE },
    { path: 'referredUserId', select: PEOPLE },
    { path: 'qualifyingOrderId', select: 'orderNumber' },
    { path: 'referrerRewardCouponId' },
    { path: 'friendRewardCouponId' },
  ]);

export const listReferrals = async ({ status, search, page, limit }: { status: AdminReferralFilter; search: string; page: number; limit: number }) => {
  const found: Record<string, unknown>[] = [];
  if (search) {
    const re = new RegExp(escapeRegex(search), 'i');
    const people = await User.find({ $or: [{ email: re }, { name: re }] }).limit(500).distinct('_id');
    found.push({ $or: [{ referralCode: re }, { referredEmail: re }, { referrerId: { $in: people } }, { referredUserId: { $in: people } }] });
  }
  const where = (s: AdminReferralFilter) => ({ $and: [s === 'suspicious' ? { suspicious: true } : statusFilter(s), ...found] });
  const [rows, counts] = await Promise.all([
    read(where(status)).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean() as unknown as Promise<Row[]>,
    Promise.all(ADMIN_REFERRAL_FILTERS.map((s) => Referral.countDocuments(where(s)))),
  ]);
  const total = counts[ADMIN_REFERRAL_FILTERS.indexOf(status)];
  return {
    referrals: rows.map(view),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    counts: Object.fromEntries(ADMIN_REFERRAL_FILTERS.map((s, i) => [s, counts[i]])) as Record<AdminReferralFilter, number>,
  };
};

export const referralTotals = async (): Promise<AdminReferralStats> => {
  const [counts, suspicious, [coupons]] = await Promise.all([
    countReferrals({}),
    Referral.countDocuments({ suspicious: true }),
    Coupon.aggregate<{ issued: number; used: number; discount: number }>([
      { $match: { category: 'referral' } },
      { $group: { _id: null, issued: { $sum: 1 }, used: { $sum: { $min: ['$usedCount', 1] } }, discount: { $sum: { $ifNull: ['$redeemedDiscount', 0] } } } },
    ]),
  ]);
  return { ...counts, suspicious, rewardsIssued: coupons?.issued ?? 0, rewardsUsed: coupons?.used ?? 0, discountGiven: coupons?.discount ?? 0 };
};

/** null: no such referral. 'ended': there is nothing left to cancel. */
export const reviewAsAdmin = async (adminId: string, id: string, action: 'approve' | 'cancel', note: string) => {
  if (!(await Referral.exists({ _id: id }))) return null;
  const seen = { suspicious: false, reviewedBy: new mongoose.Types.ObjectId(adminId), reviewedAt: new Date(), ...(note && { reviewNote: note }) };
  if (action === 'approve') await Referral.updateOne({ _id: id }, { $set: seen });
  else if (!(await cancelReferral(id, 'admin', seen))) return 'ended' as const;
  const [row] = (await read({ _id: id }).lean()) as unknown as Row[];
  return view(row);
};
