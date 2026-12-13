import type { WelcomeCouponSettings } from '@shopsphere/shared';

// The rules of the welcome coupon, in one place.
// These are the starting values: an admin can change them on /admin/coupons, and what is saved there
// (models/CouponSettings.ts) wins. A coupon keeps the rules it was created with.

export const WELCOME_COUPON_DEFAULTS: WelcomeCouponSettings = {
  enabled: true,
  discountPercent: 10,
  maxDiscount: 500,
  minPurchase: 1000,
  validityDays: 30,
};

/** What an admin may enter for each number (whole numbers only). */
export const WELCOME_COUPON_LIMITS = {
  discountPercent: { min: 1, max: 90, label: 'Discount' },
  maxDiscount: { min: 1, max: 100_000, label: 'Maximum discount' },
  minPurchase: { min: 0, max: 1_000_000, label: 'Minimum purchase' },
  validityDays: { min: 1, max: 365, label: 'Validity' },
} as const;

/** How many orders one welcome coupon can be used for. */
export const WELCOME_USAGE_LIMIT = 1;

export const WELCOME_CODE_PREFIX = 'WELCOME-';
