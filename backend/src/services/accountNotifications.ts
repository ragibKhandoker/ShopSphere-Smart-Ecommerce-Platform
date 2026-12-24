import crypto from 'node:crypto';
import { describeDevice } from '../utils/userAgent.ts';
import type { SecurityEvent } from '../views/emails/accountEmails.ts';
import { securityNotice, sellerAppliedNotice, sellerWelcomeNotice, welcomeNotice } from '../views/notifications/index.ts';
import type { CouponDoc } from './coupons.ts';
import { maskEmail, queueEmail } from './emailService.ts';
import { plainIp } from './ipLocation.ts';
import { notify, notifyMany } from './notifications.ts';
import { admins } from './orderNotifications.ts';
import { signInLockConfig } from './signInLock.ts';

// Emails and notifications about an account. None of these throws or waits for the mail server.

// The User model is plain JS, so its inferred field types are loose.
export interface AccountUser {
  _id: unknown;
  name?: unknown;
  email?: unknown;
  role?: unknown;
  seller?: unknown;
}

const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** Once per account, when it is created (services/welcome.ts). */
export const sendWelcome = async (user: AccountUser, coupon: CouponDoc | null) => {
  const seller = user.role === 'seller';
  const shopName = seller ? text((user.seller as { shopName?: unknown } | null)?.shopName) : '';
  const notified = await notify(user._id, 'welcome', welcomeNotice({ seller, shopName, coupon: coupon && { code: coupon.code, percent: coupon.value } }));
  const queued = await queueEmail({
    key: `welcome:${user._id}`,
    to: text(user.email),
    user: String(user._id),
    template: 'welcome',
    data: {
      name: text(user.name),
      ...(seller && { seller, shopName }),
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
  return notified && queued;
};

/** Once per seller, when the shop is approved for the first time (services/welcome.ts). */
export const sendSellerWelcome = async (user: AccountUser) => {
  const notified = await notify(user._id, 'welcome_seller', sellerWelcomeNotice());
  const queued = await queueEmail({
    key: `welcome_seller:${user._id}`,
    to: text(user.email),
    user: String(user._id),
    template: 'sellerWelcome',
    data: { name: text(user.name), shopName: text((user.seller as { shopName?: unknown } | null)?.shopName) },
  });
  return notified && queued;
};

/** Every admin is told that a new seller waits for approval (in the inbox, and pushed). Never throws. */
export const tellAdminsSellerApplied = async (sellerId: unknown, shopName: string, round = '') => {
  try {
    return (await notifyMany(await admins(), `seller_applied:${String(sellerId)}${round && `:${round}`}`, sellerAppliedNotice(shopName))).ok;
  } catch (err) {
    console.error('[notifications] seller application not reported:', (err as Error).message);
    return false;
  }
};

/**
 * Tells the owner that how they sign in has changed. `to` is for an email change: the old address is
 * the one that has to know. Paused sign-ins are reported once a day at most: someone else can cause them.
 */
export const sendSecurityAlert = async (user: AccountUser, event: SecurityEvent, { at = new Date(), to = text(user.email) } = {}) => {
  const { maxAttempts, lockMs } = signInLockConfig();
  const key = `security:${user._id}:${event}:${event === 'sign_in_paused' ? at.toISOString().slice(0, 10) : at.getTime()}`;
  await notify(user._id, key, securityNotice(event));
  return queueEmail({
    key,
    to,
    user: String(user._id),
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

interface NewDevice {
  userAgent: string;
  ip: string;
  /** '' when unknown. */
  location: string;
  at: Date;
  /** When the owner last revoked a device. */
  revokedAt: Date | null;
}

/**
 * A sign-in from a device that wasn't recognised. One email a day for the same kind of device at the same
 * IP address, so a browser that refuses cookies doesn't cause one at every sign-in; the key also makes
 * parallel sign-ins count once. After a device was revoked, the next sign-in is always reported.
 */
export const sendNewDeviceAlert = async (user: AccountUser, { userAgent, ip, location, at, revokedAt }: NewDevice) => {
  const device = describeDevice(userAgent);
  const kind = crypto.createHash('sha256').update([device.browser, device.os, device.type, ip].join('|')).digest('hex').slice(0, 16);
  const key = `new_device:${user._id}:${kind}:${at.toISOString().slice(0, 10)}:${revokedAt?.getTime() ?? 0}`;
  await notify(user._id, key, securityNotice('new_device', { userAgent, location }));
  return queueEmail({
    key,
    to: text(user.email),
    user: String(user._id),
    template: 'securityAlert',
    data: { name: text(user.name), event: 'new_device', at, device: { ...device, ip: plainIp(ip), location } },
  });
};
