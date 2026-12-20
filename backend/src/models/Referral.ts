import type { AdminReferralFilter, ReferralFlag, ReferralStatus } from '@shopsphere/shared';
import mongoose from 'mongoose';

// One friend of one customer, from the invitation to the reward (services/referrals.ts, services/
// referralRewards.ts, docs/REFERRALS.md).
//
// Who referred whom never changes once the friend has an account: `referredUserId` is unique, so nobody can
// have two referrers. `open` is there while the referral counts (not expired, not cancelled); with it a
// customer can have one open referral for an address, however often the invitation is sent at once.

export const REFERRAL_STATUSES = ['invited', 'registered', 'pending_purchase', 'completed', 'expired', 'cancelled'] as const satisfies readonly ReferralStatus[];
export const REFERRAL_FLAGS = ['same_network', 'same_phone', 'many_signups', 'reward_spent'] as const satisfies readonly ReferralFlag[];
export const ADMIN_REFERRAL_FILTERS = ['all', ...REFERRAL_STATUSES, 'suspicious'] as const satisfies readonly AdminReferralFilter[];

/**
 * The referrer's coupon. pending: earned, about to be created. issued. revoking: about to be taken back.
 * revoked: taken back unused. spent: to be taken back, but already used. withheld: the referrer's account is
 * closed or blocked. pending and revoking are finished by the sweep if the server stops in between.
 */
export const REWARD_STATUSES = ['none', 'pending', 'issued', 'revoking', 'revoked', 'spent', 'withheld'] as const;
export const CANCEL_REASONS = ['email_failed', 'order_refunded', 'account_closed', 'admin'] as const;

export interface ReferralDoc {
  _id: mongoose.Types.ObjectId;
  referrerId: mongoose.Types.ObjectId;
  referredUserId?: mongoose.Types.ObjectId;
  referredEmail?: string;
  referralCode: string;
  source: 'email' | 'link';
  referralStatus: ReferralStatus;
  open?: boolean;
  invitationSentAt?: Date;
  registeredAt?: Date;
  qualifyingOrderId?: mongoose.Types.ObjectId;
  qualifyingMin?: number;
  completedAt?: Date;
  cancelledAt?: Date;
  cancelReason?: (typeof CANCEL_REASONS)[number];
  referrerRewardCouponId?: mongoose.Types.ObjectId;
  friendRewardCouponId?: mongoose.Types.ObjectId;
  rewardStatus: (typeof REWARD_STATUSES)[number];
  expiresAt?: Date;
  flags: ReferralFlag[];
  suspicious: boolean;
  reviewNote?: string;
  createdAt: Date;
  updatedAt: Date;
}

const { ObjectId } = mongoose.Schema.Types;

const referralSchema = new mongoose.Schema(
  {
    referrerId: { type: ObjectId, ref: 'User', required: true, immutable: true },
    // Missing until the friend has an account.
    referredUserId: { type: ObjectId, ref: 'User' },
    // The address that was invited, or the friend signed up with. Removed when either account is deleted.
    referredEmail: { type: String, lowercase: true, trim: true },
    referralCode: { type: String, required: true, immutable: true },
    source: { type: String, enum: ['email', 'link'], required: true },
    referralStatus: { type: String, enum: REFERRAL_STATUSES, required: true },
    open: { type: Boolean },
    invitationSentAt: { type: Date },
    registeredAt: { type: Date },
    qualifyingOrderId: { type: ObjectId, ref: 'Order' },
    // The minimum when it was completed: changing the rules later doesn't undo it.
    qualifyingMin: { type: Number },
    completedAt: { type: Date },
    cancelledAt: { type: Date },
    cancelReason: { type: String, enum: CANCEL_REASONS },
    referrerRewardCouponId: { type: ObjectId, ref: 'Coupon' },
    friendRewardCouponId: { type: ObjectId, ref: 'Coupon' },
    rewardStatus: { type: String, enum: REWARD_STATUSES, default: 'none' },
    // Until when the invitation can be accepted.
    expiresAt: { type: Date },
    // For admins only (ReferralFlag). `suspicious` until one has looked at it.
    flags: { type: [{ type: String, enum: REFERRAL_FLAGS }], default: [] },
    suspicious: { type: Boolean, default: false },
    reviewNote: { type: String, maxlength: 300 },
    reviewedBy: { type: ObjectId, ref: 'User' },
    reviewedAt: { type: Date },
  },
  { timestamps: true },
);

referralSchema.index({ referredUserId: 1 }, { unique: true, partialFilterExpression: { referredUserId: { $type: 'objectId' } } });
referralSchema.index({ referrerId: 1, referredEmail: 1 }, { name: 'one_open_per_address', unique: true, partialFilterExpression: { open: true } });
referralSchema.index({ referrerId: 1, createdAt: -1 });
referralSchema.index({ referredEmail: 1 });
referralSchema.index({ referralCode: 1 });
referralSchema.index({ referralStatus: 1, createdAt: -1 });
referralSchema.index({ createdAt: -1 });
// The sweep: invitations that ran out, and rewards that weren't finished.
referralSchema.index({ expiresAt: 1 }, { partialFilterExpression: { referralStatus: 'invited' } });
referralSchema.index({ rewardStatus: 1, updatedAt: 1 });
referralSchema.index({ suspicious: 1, createdAt: -1 }, { partialFilterExpression: { suspicious: true } });

export default mongoose.model('Referral', referralSchema);
