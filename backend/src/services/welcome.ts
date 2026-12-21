import User from '../models/User.js';
import UserOnboarding from '../models/UserOnboarding.ts';
import { sendSellerWelcome, sendWelcome } from './accountNotifications.ts';
import { issueWelcomeCoupon, type CouponDoc } from './coupons.ts';
import { beginOnboarding } from './onboarding.ts';

// What happens once for every new member: their onboarding begins (docs/ONBOARDING.md), they get a welcome coupon,
// then the welcome notification and email with the coupon in it. A seller is welcomed as a seller later, when the
// shop is approved (welcomeApprovedSeller).
//
// The account is saved with `welcomePending: true`, which is removed when all are done. If something
// goes wrong in between, resumeWelcomes() finishes it later. No step can happen twice: the onboarding and the coupon
// are unique per user, and the notification and the email have one key per user.

type Member = Parameters<typeof sendWelcome>[0];

/** Never throws: the account exists already, and must work without its coupon. */
export const welcomeNewMember = async (user: Member): Promise<CouponDoc | null> => {
  try {
    await beginOnboarding(user._id, user.role);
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

/**
 * The first time a shop is approved. Only for sellers who joined with the onboarding: the others have been selling
 * for long. Being rejected and approved again is no new welcome. Never throws: the approval stands without it.
 */
export const welcomeApprovedSeller = async (userId: string) => {
  try {
    // First the flag, so that resumeWelcomes() finishes it if this is interrupted.
    const { matchedCount } = await UserOnboarding.updateOne({ userId, role: 'seller', sellerWelcomedAt: null }, { $set: { sellerWelcomePending: true } });
    if (matchedCount) await finishSellerWelcome(userId);
  } catch (err) {
    console.error('[welcome] seller not welcomed, will be tried again:', (err as Error).message);
  }
};

const finishSellerWelcome = async (userId: string) => {
  const user = (await User.findById(userId).lean()) as unknown as (Member & { seller?: { status?: string } }) | null;
  // Rejected again, or gone, before it was sent: the next approval starts over.
  const open = user?.seller?.status === 'approved';
  if (open && !(await sendSellerWelcome(user))) return;
  await UserOnboarding.updateOne({ userId, role: 'seller' }, { $unset: { sellerWelcomePending: 1 }, ...(open && { $set: { sellerWelcomedAt: new Date() } }) });
};

const GRACE_MS = 60_000;

/** Members and sellers whose welcome was interrupted. */
export const resumeWelcomes = async () => {
  const users = await User.find({ welcomePending: true, createdAt: { $lt: new Date(Date.now() - GRACE_MS) } }).limit(50);
  for (const user of users) await welcomeNewMember(user);
  const sellers = await UserOnboarding.find({ sellerWelcomePending: true, updatedAt: { $lt: new Date(Date.now() - GRACE_MS) } }).limit(50).lean();
  for (const { userId } of sellers) await welcomeApprovedSeller(String(userId));
};
