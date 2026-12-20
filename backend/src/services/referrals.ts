import { randomInt } from 'node:crypto';
import type { ApiErrorCode, ReferralEntry, ReferralFilter, ReferralStats, ReferralStatus } from '@shopsphere/shared';
import mongoose from 'mongoose';
import Coupon from '../models/Coupon.ts';
import Referral, { type ReferralDoc } from '../models/Referral.ts';
import User from '../models/User.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { DAY_MS } from '../utils/days.ts';
import { mailbox } from '../utils/mailbox.ts';
import { readReferralToken, signReferralToken } from '../utils/referralToken.ts';
import { siteUrl } from '../views/emails/layout.ts';
import { invitationSentNotice } from '../views/notifications/index.ts';
import { CODE_ALPHABET, couponState, type CouponDoc } from './coupons.ts';
import { queueEmail } from './emailService.ts';
import { notify } from './notifications.ts';
import { giveBack, limitOf, takeForAddress, takeToday, type Place } from './referralQuota.ts';
import { getReferralSettings } from './referralSettings.ts';

// "Refer a friend" (docs/REFERRALS.md): the code and link, sending invitations, and what a customer sees of
// their referrals. What happens once the friend signs up and orders: services/referralRewards.ts.

// ---------- The code ----------

const CODE_LENGTH = 10;

/** The account's own code, made the first time it is needed. It never changes. */
export const referralCodeOf = async (userId: string): Promise<string> => {
  for (let attempt = 0; attempt < 6; attempt++) {
    const user = (await User.findById(userId).select('+referralCode').lean()) as { referralCode?: string } | null;
    if (!user) throw new Error('No such account');
    if (user.referralCode) return user.referralCode;
    const referralCode = Array.from({ length: CODE_LENGTH }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
    try {
      // Of two requests at once only one can set it; the other reads it in the next round.
      await User.updateOne({ _id: userId, referralCode: { $exists: false } }, { $set: { referralCode } }, { timestamps: false });
    } catch (err) {
      // Somebody else has this code.
      if ((err as { code?: number }).code !== 11000) throw err;
    }
  }
  throw new Error('No free referral code found');
};

/** A full address, or only the path when the site's address isn't configured. */
export const referralLink = (code: string) => `${siteUrl()}/register?ref=${code}`;

// ---------- Inviting ----------

export interface ReferralProblem {
  status: number;
  code: ApiErrorCode;
  message: string;
  /** Seconds. */
  retryAfter?: number;
}
type Invited = { referral: ReferralDoc; limit: Awaited<ReturnType<typeof limitOf>> };

const refuse = (status: number, code: ApiErrorCode, message: string, retryAfter?: number): { problem: ReferralProblem } => ({
  problem: { status, code, message, ...(retryAfter && { retryAfter }) },
});

// Not "has an account": that would let anyone look up who shops here.
const NOT_POSSIBLE = refuse(409, 'REFERRAL_NOT_POSSIBLE', 'This email address can’t be invited. Your friend may already be with ShopSphere.');
const ALREADY_INVITED = refuse(409, 'REFERRAL_DUPLICATE', 'You have already invited this friend. The invitation is still waiting for them.');

/** "a***@gmail.com" */
export const maskFriend = (email: string) => email.replace(/^(.)[^@]*/, '$1***');

export const inviteFriend = async (userId: string, email: string): Promise<Invited | { problem: ReferralProblem }> => {
  const settings = await getReferralSettings();
  if (!settings.enabled) return refuse(409, 'REFERRAL_DISABLED', 'Inviting friends is paused right now. Please check back later.');
  // Without the site's address there is no link to put in the email.
  if (!siteUrl()) return refuse(503, 'EMAIL_UNAVAILABLE', 'Invitations can’t be sent right now. Please try again later.');

  const me = (await User.findById(userId).select('email').lean()) as { email: string } | null;
  if (!me) return refuse(404, 'NOT_FOUND', 'Account not found');
  if (mailbox(me.email) === mailbox(email)) return refuse(400, 'REFERRAL_SELF', 'That’s your own email address. Enter a friend’s.');

  const now = new Date();
  const pair = { referrerId: userId, referredEmail: email };
  // Run out, but not yet noticed by the sweep.
  await Referral.updateMany({ ...pair, referralStatus: 'invited', expiresAt: { $lte: now } }, { $set: { referralStatus: 'expired' }, $unset: { open: 1 } });
  const [open, customer] = await Promise.all([Referral.findOne({ ...pair, open: true }).select('referralStatus').lean(), User.exists({ email })]);
  if (customer || (open && open.referralStatus !== 'invited')) return NOT_POSSIBLE;
  if (open) return ALREADY_INVITED;

  // The referral comes first: its unique index lets only one of several requests at once go on.
  const referralCode = await referralCodeOf(userId);
  const expiresAt = new Date(now.getTime() + settings.attributionDays * DAY_MS);
  let referral: ReferralDoc;
  try {
    const doc = await Referral.create({ ...pair, referralCode, source: 'email', referralStatus: 'invited', open: true, invitationSentAt: now, expiresAt });
    referral = doc.toObject() as unknown as ReferralDoc;
  } catch (err) {
    if ((err as { code?: number }).code === 11000) return ALREADY_INVITED;
    throw err;
  }
  const { _id } = referral;

  // Only an invitation that was really sent stays, and counts for the limits.
  const places: Place[] = [];
  const undo = () => Promise.all([Referral.deleteOne({ _id }), giveBack(places)]);
  try {
    const day = await takeToday(userId, settings.dailyInviteLimit);
    if (!day) {
      await undo();
      const { resetsAt } = await limitOf(userId, settings.dailyInviteLimit);
      const seconds = Math.max(1, Math.ceil((resetsAt.getTime() - Date.now()) / 1000));
      return refuse(429, 'REFERRAL_DAILY_LIMIT', 'You have reached your daily referral invitation limit. Please try again tomorrow.', seconds);
    }
    places.push(day);
    const address = await takeForAddress(email, settings.invitesPerEmail, settings.inviteWindowDays);
    if (!address) {
      await undo();
      return refuse(429, 'REFERRAL_EMAIL_LIMIT', 'This address has been sent enough invitations for now. Please try again in a few weeks.');
    }
    places.push(address);
    const queued = await queueEmail({
      key: `referral:${_id}:invitation`,
      to: email,
      template: 'referralInvitation',
      data: { referral: String(_id), link: referralLink(referralCode), reward: settings.friendReward, validityDays: settings.couponValidityDays, expiresAt },
    });
    if (!queued) {
      await undo();
      return refuse(503, 'EMAIL_SEND_FAILED', 'We couldn’t send the invitation right now. Please try again in a few minutes.');
    }
  } catch (err) {
    await undo();
    throw err;
  }

  // On the site only: an email about every email they send would be one too many.
  await notify(userId, `referral:${_id}:sent`, invitationSentNotice(maskFriend(email)));
  return { referral, limit: await limitOf(userId, settings.dailyInviteLimit) };
};

// ---------- The link ----------

interface Referrer {
  _id: mongoose.Types.ObjectId;
  email: string;
}
/** The customer with this code, unless the account is blocked or closed. */
const referrerWith = (referralCode: string) =>
  User.findOne({ referralCode, role: { $ne: 'admin' }, isActive: { $ne: false }, deletedAt: null, deletionScheduledAt: null })
    .select('email')
    .lean() as unknown as Promise<Referrer | null>;

/** Somebody opened a referral link. null: the code is wrong, or the programme is switched off. */
export const openReferralLink = async (code: string) => {
  const settings = await getReferralSettings();
  if (!code || !settings.enabled || !(await referrerWith(code))) return null;
  const expiresAt = new Date(Date.now() + settings.attributionDays * DAY_MS);
  return { token: signReferralToken(code, expiresAt), expiresAt, offer: { friendReward: settings.friendReward, couponValidityDays: settings.couponValidityDays } };
};

/**
 * Who referred the person who is signing up with this address. null: nobody, also when the token is forged or
 * too old, or the referral isn't allowed. Never a reason to refuse the sign-up itself.
 */
export const referrerFor = async (token: string | undefined, email: string): Promise<mongoose.Types.ObjectId | null> => {
  const code = token ? readReferralToken(token) : null;
  if (!code) return null;
  const [settings, referrer] = await Promise.all([getReferralSettings(), referrerWith(code)]);
  if (!settings.enabled || !referrer || mailbox(referrer.email) === mailbox(email)) return null;
  // Their own invitation ran out, or this address was a referral of the same customer before.
  const last = (await Referral.findOne({ referrerId: referrer._id, referredEmail: email }).sort({ createdAt: -1 }).lean()) as unknown as ReferralDoc | null;
  const usable = !last || statusNow(last) === 'invited' || last.cancelReason === 'email_failed';
  return usable ? referrer._id : null;
};

/** What a new account is saved with. The referrer is looked at again: they may have closed their account since. */
export const referredFields = async (referrerId: unknown) =>
  referrerId && (await User.exists({ _id: String(referrerId), isActive: { $ne: false }, deletedAt: null }))
    ? { referredBy: String(referrerId), referralJoinedAt: new Date(), referralPending: true }
    : {};

// ---------- What the customer sees ----------

const NOTES: Record<NonNullable<ReferralDoc['cancelReason']>, string> = {
  email_failed: 'The invitation email couldn’t be delivered',
  order_refunded: 'The qualifying order was cancelled or refunded',
  account_closed: 'The account was closed',
  admin: 'Cancelled by ShopSphere',
};
export const noteOf = (r: Pick<ReferralDoc, 'cancelReason'>) => (r.cancelReason ? NOTES[r.cancelReason] : null);

/** Invitations run out by the clock, also before the sweep has noted it. */
export const statusNow = (r: Pick<ReferralDoc, 'referralStatus' | 'expiresAt'>, now = new Date()): ReferralStatus =>
  r.referralStatus === 'invited' && r.expiresAt && r.expiresAt <= now ? 'expired' : r.referralStatus;

const WAITING: readonly ReferralStatus[] = ['invited', 'registered', 'pending_purchase'];

const rewardOf = (r: ReferralDoc, status: ReferralStatus, used: boolean): ReferralEntry['reward'] => {
  if (r.rewardStatus === 'issued') return used ? 'used' : 'earned';
  if (r.rewardStatus === 'spent') return 'used';
  if (r.rewardStatus === 'revoked') return 'revoked';
  return WAITING.includes(status) || r.rewardStatus === 'pending' ? 'pending' : 'none';
};

export const referralView = (r: ReferralDoc, rewardUsed = false): BeforeJson<ReferralEntry> => {
  const status = statusNow(r);
  return {
    id: String(r._id),
    friend: r.referredEmail ? maskFriend(r.referredEmail) : null,
    source: r.source,
    status,
    invitedAt: r.invitationSentAt ?? null,
    registeredAt: r.registeredAt ?? null,
    purchase: status === 'completed' ? 'completed' : status === 'pending_purchase' ? 'ordered' : r.cancelReason === 'order_refunded' ? 'cancelled' : 'none',
    completedAt: r.completedAt ?? null,
    reward: rewardOf(r, status, rewardUsed),
    // What an admin wrote about it stays between the admins.
    note: noteOf(r),
    createdAt: r.createdAt,
  };
};

/** A status as a database filter, with invitations that ran out counted as expired. */
export const statusFilter = (status: ReferralFilter, now = new Date()): Record<string, unknown> => {
  if (status === 'all') return {};
  if (status === 'invited') return { referralStatus: 'invited', expiresAt: { $gt: now } };
  if (status === 'expired') return { $or: [{ referralStatus: 'expired' }, { referralStatus: 'invited', expiresAt: { $lte: now } }] };
  return { referralStatus: status };
};

export const historyOf = async (userId: string, { status, page, limit }: { status: ReferralFilter; page: number; limit: number }) => {
  const filter = { referrerId: userId, ...statusFilter(status) };
  const [rows, total] = await Promise.all([
    Referral.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean() as unknown as Promise<ReferralDoc[]>,
    Referral.countDocuments(filter),
  ]);
  const used = new Set((await Coupon.find({ _id: { $in: rows.flatMap((r) => r.referrerRewardCouponId ?? []) }, usedCount: { $gt: 0 } }).distinct('_id')).map(String));
  return { referrals: rows.map((r) => referralView(r, used.has(String(r.referrerRewardCouponId)))), total, page, pages: Math.max(1, Math.ceil(total / limit)) };
};

/** Counted from the records every time, for one customer or (admins) for all. */
export const countReferrals = async (who: { referrerId?: string }) => {
  const count = (filter: Record<string, unknown>) => Referral.countDocuments({ ...who, ...filter });
  const [invitationsSent, registered, successful, pending] = await Promise.all([
    count({ invitationSentAt: { $exists: true }, cancelReason: { $ne: 'email_failed' } }),
    count({ registeredAt: { $exists: true } }),
    count({ referralStatus: 'completed' }),
    count({ $or: [statusFilter('invited'), { referralStatus: { $in: ['registered', 'pending_purchase'] } }] }),
  ]);
  return { invitationsSent, registered, successful, pending };
};

export const statsOf = async (userId: string): Promise<ReferralStats> => {
  const [{ registered, ...counts }, coupons] = await Promise.all([
    countReferrals({ referrerId: userId }),
    Coupon.find({ user: userId, category: 'referral' }).lean<CouponDoc[]>(),
  ]);
  // One that was used and then taken back (an order was refunded) isn't a reward any more either.
  const kept = coupons.filter((c) => c.status === 'active');
  return { ...counts, registeredFriends: registered, rewardsEarned: kept.length, rewardsAvailable: kept.filter((c) => couponState(c) === 'active').length };
};
