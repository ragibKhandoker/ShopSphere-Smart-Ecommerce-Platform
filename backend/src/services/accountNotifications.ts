import type { SecurityEvent } from '../views/emails/accountEmails.ts';
import type { CouponDoc } from './coupons.ts';
import { maskEmail, queueEmail } from './emailService.ts';
import { signInLockConfig } from './signInLock.ts';

// Emails about an account. Neither of these throws or waits for the mail server.

// The User model is plain JS, so its inferred field types are loose.
interface AccountUser {
  _id: unknown;
  name?: unknown;
  email?: unknown;
  role?: unknown;
  seller?: unknown;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** Once per account, when it is created (services/welcome.ts). */
export const sendWelcome = (user: AccountUser, coupon: CouponDoc | null) => {
  const shopName = user.role === 'seller' ? text((user.seller as { shopName?: unknown } | null)?.shopName) : '';
  return queueEmail({
    key: `welcome:${user._id}`,
    to: text(user.email),
    template: 'welcome',
    data: {
      name: text(user.name),
      ...(shopName && { shopName }),
      ...(coupon && {
        coupon: {
          code: coupon.code,
          percent: coupon.value,
          maxDiscount: coupon.maxDiscount ?? 0,
          minPurchase: coupon.minPurchase,
          expiresAt: coupon.expiresAt,
        },
      }),
    },
  });
};

/**
 * Tells the owner that how they sign in has changed. `to` is for an email change: the old address is
 * the one that has to know. Paused sign-ins are reported once a day at most: someone else can cause them.
 */
export const sendSecurityAlert = (user: AccountUser, event: SecurityEvent, { at = new Date(), to = text(user.email) } = {}) => {
  const { maxAttempts, lockMs } = signInLockConfig();
  return queueEmail({
    key: `security:${user._id}:${event}:${event === 'sign_in_paused' ? at.toISOString().slice(0, 10) : at.getTime()}`,
    to,
    template: 'securityAlert',
    data: {
      name: text(user.name),
      event,
      at,
      ...(event === 'email_changed' && { newEmail: maskEmail(text(user.email)) }),
      ...(event === 'sign_in_paused' && { attempts: maxAttempts, minutes: Math.round(lockMs / 60_000) }),
    },
  });
};
