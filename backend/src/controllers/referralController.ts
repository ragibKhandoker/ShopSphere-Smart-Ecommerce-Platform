import type {
  InviteFriendResponse,
  ReferralDashboardResponse,
  ReferralHistoryResponse,
  ReferralRewardsResponse,
  ValidateReferralResponse,
} from '@shopsphere/shared';
import type { Request } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { couponsOf, couponView } from '../services/coupons.ts';
import { limitOf } from '../services/referralQuota.ts';
import { historyOf, inviteFriend, openReferralLink, referralCodeOf, referralLink, referralView, statsOf } from '../services/referrals.ts';
import { getReferralSettings, programOf } from '../services/referralSettings.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { inviteFriendRequest, referralHistoryRequest, validateReferralRequest } from '../validators/referralValidator.ts';

// Refer a friend (docs/REFERRALS.md). The referrer is always the signed-in account, never from the request.

const currentUserId = (req: Request) => (req as Request & { user: { id: string } }).user.id;

// POST /api/v1/referrals/invite   body: { email }
export const invite = async (req: Request, res: Reply<InviteFriendResponse>) => {
  const { email } = validated(req, inviteFriendRequest).body;
  const result = await inviteFriend(currentUserId(req), email);
  if ('problem' in result) {
    const { status, code, message, retryAfter } = result.problem;
    if (retryAfter) res.set('Retry-After', String(retryAfter));
    return fail(res, status, code, message, retryAfter ? { retryAfter } : {});
  }
  res.status(201).json({ success: true, message: 'Your invitation is on its way.', referral: referralView(result.referral), limit: result.limit });
};

// GET /api/v1/referrals/dashboard
export const getDashboard = async (req: Request, res: Reply<ReferralDashboardResponse>) => {
  const userId = currentUserId(req);
  const [settings, code, stats] = await Promise.all([getReferralSettings(), referralCodeOf(userId), statsOf(userId)]);
  const limit = await limitOf(userId, settings.dailyInviteLimit);
  res.json({ success: true, program: programOf(settings), code, link: referralLink(code), limit, stats });
};

// GET /api/v1/referrals/history?status=&page=&limit=   Newest first.
export const getHistory = async (req: Request, res: Reply<ReferralHistoryResponse>) => {
  res.json({ success: true, ...(await historyOf(currentUserId(req), validated(req, referralHistoryRequest).query)) });
};

// GET /api/v1/referrals/rewards   The account's referral coupons; they are also under My coupons.
export const getRewards = async (req: Request, res: Reply<ReferralRewardsResponse>) => {
  const coupons = (await couponsOf(currentUserId(req))).filter((c) => c.category === 'referral');
  res.json({ success: true, coupons: coupons.map(couponView) });
};

// GET /api/v1/referrals/validate/:code   (public) Nothing in the answer says whose code it is.
export const validateCode = async (req: Request, res: Reply<ValidateReferralResponse>) => {
  const opened = await openReferralLink(validated(req, validateReferralRequest).params.code);
  if (!opened) return fail(res, 404, 'REFERRAL_CODE_INVALID', 'This referral link is not valid any more. You can still create an account.');
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, valid: true, ...opened });
};
