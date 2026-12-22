import type { AdminReferralListResponse, AdminReferralStatsResponse, ReferralSettingsResponse, ReviewReferralResponse, SaveReferralSettingsResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { audit } from '../services/auditLog.ts';
import { listReferrals, referralTotals, reviewAsAdmin } from '../services/referralAdmin.ts';
import { getReferralSettings, saveReferralSettings } from '../services/referralSettings.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { listReferralsRequest, referralSettingsRequest, reviewReferralRequest } from '../validators/referralValidator.ts';

// /api/v1/admin/referrals (docs/REFERRALS.md). Admins only: checked by the router.

const adminId = (req: Request) => (req as Request & { user: { id: string } }).user.id;

// GET /api/v1/admin/referrals?status=&search=&page=&limit=
export const getReferrals = async (req: Request, res: Reply<AdminReferralListResponse>) => {
  res.json({ success: true, ...(await listReferrals(validated(req, listReferralsRequest).query)) });
};

// GET /api/v1/admin/referrals/stats
export const getReferralStats = async (_req: Request, res: Reply<AdminReferralStatsResponse>) => {
  res.json({ success: true, stats: await referralTotals() });
};

// GET /api/v1/admin/referrals/settings
export const getReferralRules = async (_req: Request, res: Reply<ReferralSettingsResponse>) => {
  res.json({ success: true, settings: await getReferralSettings() });
};

// PUT /api/v1/admin/referrals/settings   Applies from now on. Coupons already given out keep their terms.
export const updateReferralRules = async (req: Request, res: Reply<SaveReferralSettingsResponse>) => {
  const settings = await saveReferralSettings(validated(req, referralSettingsRequest).body, adminId(req));
  const { enabled, dailyInviteLimit, minQualifyingPurchase, referrerReward, friendReward } = settings;
  audit(req, {
    action: 'referral.settings_updated',
    category: 'business',
    description: `Referral programme settings saved (${enabled ? 'on' : 'off'})`,
    resourceType: 'referral_settings',
    metadata: { enabled, dailyInviteLimit, minQualifyingPurchase, referrerReward: `${referrerReward.value} ${referrerReward.type}`, friendReward: `${friendReward.value} ${friendReward.type}` },
  });
  res.json({ success: true, message: 'Referral settings saved', settings });
};

// PATCH /api/v1/admin/referrals/:id   body: { action: 'approve' | 'cancel', note? }
export const reviewReferral = async (req: Request, res: Reply<ReviewReferralResponse>) => {
  const { params, body } = validated(req, reviewReferralRequest);
  const referral = await reviewAsAdmin(adminId(req), params.id, body.action, body.note);
  if (!referral) return fail(res, 404, 'NOT_FOUND', 'Referral not found');
  if (referral === 'ended') return fail(res, 409, 'CONFLICT', 'This referral has already ended.');
  const approved = body.action === 'approve';
  audit(req, {
    action: 'referral.reviewed',
    category: 'business',
    description: approved ? 'Referral reviewed: nothing wrong' : 'Referral cancelled, its coupons switched off',
    resourceType: 'referral',
    resourceId: params.id,
    metadata: { result: body.action, note: body.note },
  });
  res.json({ success: true, message: approved ? 'Marked as reviewed' : 'Referral cancelled', referral });
};
