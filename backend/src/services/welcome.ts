import User from '../models/User.js';
import { sendWelcome } from './accountNotifications.ts';
import { issueWelcomeCoupon, type CouponDoc } from './coupons.ts';

// What happens once for every new member: a welcome coupon, then the welcome email with the coupon in it.
//
// The account is saved with `welcomePending: true`, which is removed when both are done. If something
// goes wrong in between, resumeWelcomes() finishes it later. Neither step can happen twice: the coupon
// is unique per user and the email has one key per user.

type Member = Parameters<typeof sendWelcome>[0];

/** Never throws: the account exists already, and must work without its coupon. */
export const welcomeNewMember = async (user: Member): Promise<CouponDoc | null> => {
  try {
    const coupon = await issueWelcomeCoupon(String(user._id));
    if (await sendWelcome(user, coupon)) {
      await User.updateOne({ _id: user._id }, { $unset: { welcomePending: 1 } }, { timestamps: false });
    }
    return coupon;
  } catch (err) {
    console.error('[welcome] not finished, will be tried again:', (err as Error).message);
    return null;
  }
};

const GRACE_MS = 60_000;

/** Members whose welcome was interrupted. */
export const resumeWelcomes = async () => {
  const users = await User.find({ welcomePending: true, createdAt: { $lt: new Date(Date.now() - GRACE_MS) } }).limit(50);
  for (const user of users) await welcomeNewMember(user);
};
