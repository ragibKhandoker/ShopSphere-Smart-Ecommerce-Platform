import type { ReferralSettings } from '@shopsphere/shared';

// The rules of "Refer a friend", in one place (docs/REFERRALS.md).
// These are the starting values: an admin can change them on /admin/referrals, and what is saved there
// (models/ReferralSettings.ts) wins. A coupon keeps the rules it was created with.

const REWARD = { type: 'percentage', value: 10, maxDiscount: 500, minPurchase: 1000 } as const;

export const REFERRAL_DEFAULTS: ReferralSettings = {
  enabled: true,
  dailyInviteLimit: 10,
  invitesPerEmail: 3,
  inviteWindowDays: 30,
  attributionDays: 30,
  referrerReward: REWARD,
  friendReward: REWARD,
  minQualifyingPurchase: 1000,
  qualifyingStatus: 'delivered',
  couponValidityDays: 30,
};

/** What an admin may enter for each number (whole numbers only). */
export const REFERRAL_LIMITS = {
  dailyInviteLimit: { min: 1, max: 100, label: 'Daily limit' },
  invitesPerEmail: { min: 1, max: 10, label: 'Invitations per address' },
  inviteWindowDays: { min: 1, max: 365, label: 'Period' },
  attributionDays: { min: 1, max: 365, label: 'Link validity' },
  minQualifyingPurchase: { min: 0, max: 1_000_000, label: 'Minimum order' },
  couponValidityDays: { min: 1, max: 365, label: 'Coupon validity' },
  value: { min: 1, max: 100_000, label: 'Discount' },
  maxDiscount: { min: 1, max: 100_000, label: 'Maximum discount' },
  minPurchase: { min: 0, max: 1_000_000, label: 'Minimum purchase' },
} as const;
export const MAX_REWARD_PERCENT = 90;

/** How many orders one referral coupon can be used for. */
export const REFERRAL_USAGE_LIMIT = 1;
export const REFERRAL_CODE_PREFIXES = { referrer: 'REF-REWARD-', friend: 'REF-FRIEND-' } as const;

/** "Your coupon is about to expire" goes out this long before. */
export const EXPIRY_REMINDER_DAYS = 3;
/** More friends than this through one code within a day is worth an admin's look. */
export const MANY_SIGNUPS = 5;
