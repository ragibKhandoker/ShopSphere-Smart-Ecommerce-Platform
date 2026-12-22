// /api/v1/referrals and /api/v1/admin/referrals: inviting friends, and the coupons both get (docs/REFERRALS.md).
import type { ApiOk, FilterOptions, IsoDate, PageOptions, PaginatedResponse } from './common.ts';
import type { Coupon, CouponState } from './coupon.ts';

/**
 * invited → registered → pending_purchase (an order that can count was placed) → completed.
 * expired: nobody joined in time. cancelled: the email couldn't be delivered, the order was refunded, an
 * account was closed, or an admin stopped it.
 */
export type ReferralStatus = 'invited' | 'registered' | 'pending_purchase' | 'completed' | 'expired' | 'cancelled';

/** One side's coupon. */
export interface ReferralReward {
  type: 'percentage' | 'fixed';
  /** Percent, or taka. */
  value: number;
  /** The most a percentage can take off, in taka. null: no limit, and always for a fixed amount. */
  maxDiscount: number | null;
  /** The products in the order it is used for must cost at least this much. */
  minPurchase: number;
}

/** How far the friend's order has to be, besides being paid. */
export type ReferralQualifyingStatus = 'placed' | 'shipped' | 'delivered';

/** What people are told about the programme. */
export interface ReferralProgram {
  enabled: boolean;
  referrerReward: ReferralReward;
  friendReward: ReferralReward;
  /** What the products of the friend's order must cost, before discount and delivery. */
  minQualifyingPurchase: number;
  qualifyingStatus: ReferralQualifyingStatus;
  couponValidityDays: number;
  /** How long an invitation and an opened link count. */
  attributionDays: number;
}

// ---------- The customer ----------

/** POST /referrals/invite */
export interface InviteFriendRequest {
  email: string;
}

export interface ReferralLimit {
  daily: number;
  usedToday: number;
  remaining: number;
  /** Midnight in Bangladesh. */
  resetsAt: IsoDate;
}

export interface ReferralStats {
  /** Emails sent. A link shared in another way isn't one. */
  invitationsSent: number;
  registeredFriends: number;
  successful: number;
  /** Invited or registered, and nothing earned yet. */
  pending: number;
  /** Referral coupons this account was given, without the ones taken back. */
  rewardsEarned: number;
  /** Of those: still valid and unused. */
  rewardsAvailable: number;
}

/** An invited friend, without anything that says who they are. */
export interface ReferralEntry {
  id: string;
  /** "a***@gmail.com". null: the friend's account was deleted. */
  friend: string | null;
  /** link: they used the link without being emailed an invitation. */
  source: 'email' | 'link';
  status: ReferralStatus;
  invitedAt: IsoDate | null;
  registeredAt: IsoDate | null;
  purchase: 'none' | 'ordered' | 'completed' | 'cancelled';
  completedAt: IsoDate | null;
  /** The referrer's own coupon. */
  reward: 'pending' | 'earned' | 'used' | 'revoked' | 'none';
  /** Why it was cancelled, in a sentence. */
  note: string | null;
  createdAt: IsoDate;
}

export type InviteFriendResponse = ApiOk<{ message: string; referral: ReferralEntry; limit: ReferralLimit }>;

/** GET /referrals/dashboard */
export type ReferralDashboardResponse = ApiOk<{ program: ReferralProgram; code: string; link: string; limit: ReferralLimit; stats: ReferralStats }>;

export type ReferralFilter = ReferralStatus | 'all';

/** GET /referrals/history?status=&page=&limit= */
export interface ReferralHistoryQuery extends PageOptions {
  status?: ReferralFilter;
}
export type ReferralHistoryResponse = PaginatedResponse<'referrals', ReferralEntry>;

/** GET /referrals/rewards: the account's referral coupons, newest first. */
export type ReferralRewardsResponse = ApiOk<{ coupons: Coupon[] }>;

/**
 * GET /referrals/validate/:code (public). `token` is the server's signed word that this code was valid now:
 * send it along as `referralToken` when signing up. It says nothing about who the referrer is.
 */
export type ValidateReferralResponse = ApiOk<{
  valid: true;
  token: string;
  expiresAt: IsoDate;
  offer: Pick<ReferralProgram, 'friendReward' | 'couponValidityDays'>;
}>;

// ---------- Admin ----------

/** Also the body of PUT /admin/referrals/settings. */
export interface ReferralSettings extends ReferralProgram {
  /** Invitations one customer can send per day (Bangladesh time). */
  dailyInviteLimit: number;
  /** Invitations one address can get within `inviteWindowDays`, from all customers together. */
  invitesPerEmail: number;
  inviteWindowDays: number;
}
export type ReferralSettingsResponse = ApiOk<{ settings: ReferralSettings }>;
export type SaveReferralSettingsResponse = ApiOk<{ message: string; settings: ReferralSettings }>;

/** Something for an admin to look at. None of these stops a referral by itself. */
export type ReferralFlag =
  // signed up from an address one of the referrer's devices uses: often simply the same family
  | 'same_network'
  | 'same_phone'
  // many friends joined through one code within a day
  | 'many_signups'
  // the order was refunded after the referrer had used the coupon
  | 'reward_spent';

interface AdminReferralCoupon {
  code: string;
  state: CouponState;
}

export interface AdminReferral {
  id: string;
  /** null when the account was deleted. */
  referrer: { id: string; name: string; email: string } | null;
  friend: { id: string; name: string } | null;
  email: string | null;
  code: string;
  source: 'email' | 'link';
  status: ReferralStatus;
  invitedAt: IsoDate | null;
  registeredAt: IsoDate | null;
  completedAt: IsoDate | null;
  expiresAt: IsoDate | null;
  order: { id: string; orderNumber: string } | null;
  referrerCoupon: AdminReferralCoupon | null;
  friendCoupon: AdminReferralCoupon | null;
  flags: ReferralFlag[];
  /** Flagged, and no admin has looked at it yet. */
  suspicious: boolean;
  note: string | null;
  createdAt: IsoDate;
}

export type AdminReferralFilter = ReferralFilter | 'suspicious';
/** Query of GET /admin/referrals. `search`: part of an email, a name or a referral code. */
export type AdminReferralQuery = FilterOptions<AdminReferralFilter>;
export type AdminReferralListResponse = PaginatedResponse<'referrals', AdminReferral> & { counts: Record<AdminReferralFilter, number> };

export interface AdminReferralStats {
  invitationsSent: number;
  registered: number;
  successful: number;
  pending: number;
  rewardsIssued: number;
  rewardsUsed: number;
  /** What the used ones took off, in taka. */
  discountGiven: number;
  suspicious: number;
}
/** GET /admin/referrals/stats */
export type AdminReferralStatsResponse = ApiOk<{ stats: AdminReferralStats }>;

/** PATCH /admin/referrals/:id. approve: looked at, nothing wrong. cancel: stops it and takes back unused coupons. */
export interface ReviewReferralRequest {
  action: 'approve' | 'cancel';
  note?: string;
}
export type ReviewReferralResponse = ApiOk<{ message: string; referral: AdminReferral }>;
