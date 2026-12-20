import type { ReferralReward, ReferralSettings as Settings } from '@shopsphere/shared';
import mongoose from 'mongoose';

/** The referral rules saved by an admin: one document, or none while the defaults are in use (config/referralConfig.ts). */
export const REFERRAL_SETTINGS_ID = 'referrals';
export const QUALIFYING_STATUSES = ['placed', 'shipped', 'delivered'] as const satisfies readonly Settings['qualifyingStatus'][];
export const REWARD_TYPES = ['percentage', 'fixed'] as const satisfies readonly ReferralReward['type'][];

const rewardSchema = new mongoose.Schema(
  {
    type: { type: String, enum: REWARD_TYPES },
    value: { type: Number, min: 1 },
    maxDiscount: { type: Number, default: null },
    minPurchase: { type: Number, min: 0 },
  },
  { _id: false },
);

const referralSettingsSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    enabled: Boolean,
    dailyInviteLimit: Number,
    invitesPerEmail: Number,
    inviteWindowDays: Number,
    attributionDays: Number,
    referrerReward: { type: rewardSchema, default: undefined },
    friendReward: { type: rewardSchema, default: undefined },
    minQualifyingPurchase: Number,
    qualifyingStatus: { type: String, enum: QUALIFYING_STATUSES },
    couponValidityDays: Number,
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

export default mongoose.model('ReferralSettings', referralSettingsSchema);
