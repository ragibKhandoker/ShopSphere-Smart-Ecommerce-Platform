// Input checks for the coupon endpoints: { data, errors } with only the cleaned fields.
import type { WelcomeCouponSettings } from '@shopsphere/shared';
import { WELCOME_COUPON_LIMITS } from '../config/couponConfig.ts';

type Body = Record<string, unknown>;
type Errors = Record<string, string>;

/** A typed-in code: upper case, without spaces. '' when it can't be a code at all. */
export const cleanCouponCode = (value: unknown) => {
  const code = typeof value === 'string' ? value.replace(/\s+/g, '').toUpperCase() : '';
  return /^[A-Z0-9-]{4,40}$/.test(code) ? code : '';
};

// PUT /api/admin/coupons/settings
export const validateWelcomeRules = (body: Body = {}) => {
  const errors: Errors = {};
  const data = { enabled: body.enabled } as WelcomeCouponSettings;
  if (typeof body.enabled !== 'boolean') errors.enabled = 'Choose whether new members get a coupon';

  for (const [name, { min, max, label }] of Object.entries(WELCOME_COUPON_LIMITS)) {
    const value = body[name];
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
      errors[name] = `${label} must be a whole number from ${min.toLocaleString('en-IN')} to ${max.toLocaleString('en-IN')}`;
    } else {
      data[name as keyof typeof WELCOME_COUPON_LIMITS] = value;
    }
  }
  return { data, errors };
};
