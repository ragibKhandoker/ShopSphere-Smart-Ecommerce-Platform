import type { CouponFilter, ValidateCouponRequest, WelcomeCouponSettings } from '@shopsphere/shared';
import * as z from 'zod';
import { WELCOME_COUPON_LIMITS } from '../config/couponConfig.ts';
import { cartItems } from './cartValidator.ts';
import { choice, idInUrl, paging, searchText } from './commonValidator.ts';

/** A typed-in code: upper case, without spaces. '' when it can't be a code at all. */
export const cleanCouponCode = (value: unknown) => {
  const code = typeof value === 'string' ? value.replace(/\s+/g, '').toUpperCase() : '';
  return /^[A-Z0-9-]{4,40}$/.test(code) ? code : '';
};

// GET /api/v1/coupons/:id   A malformed id answers like somebody else's coupon: not found.
export const couponRequest = {
  params: z.object({ id: idInUrl('Coupon not found', 'NOT_FOUND', 404) }),
};

// POST /api/v1/coupons/validate
// Anything that can't be a code becomes '': the coupon check refuses it like an unknown code.
export const validateCouponRequest = {
  body: z.strictObject({
    items: cartItems,
    code: z.unknown().optional().transform(cleanCouponCode),
  }) satisfies z.ZodType<ValidateCouponRequest>,
};

// ---------- Admin ----------

export const COUPON_FILTERS = ['all', 'active', 'used', 'expired'] as const satisfies readonly CouponFilter[];

// GET /api/v1/admin/coupons
export const listCouponsRequest = {
  query: z.object({ status: choice('status', COUPON_FILTERS, 'all'), search: searchText, ...paging(20) }),
};

/** The form sends real numbers; "10" as text is refused. */
const limited = ({ min, max, label }: { min: number; max: number; label: string }) => {
  const message = `${label} must be a whole number from ${min.toLocaleString('en-IN')} to ${max.toLocaleString('en-IN')}`;
  return z.number(message).int(message).min(min, message).max(max, message);
};

// PUT /api/v1/admin/coupons/settings
export const couponSettingsRequest = {
  body: z.strictObject({
    enabled: z.boolean('Choose whether new members get a coupon'),
    discountPercent: limited(WELCOME_COUPON_LIMITS.discountPercent),
    maxDiscount: limited(WELCOME_COUPON_LIMITS.maxDiscount),
    minPurchase: limited(WELCOME_COUPON_LIMITS.minPurchase),
    validityDays: limited(WELCOME_COUPON_LIMITS.validityDays),
  }) satisfies z.ZodType<WelcomeCouponSettings>,
};
