import type { InviteFriendRequest, ReferralFilter, ReferralReward, ReferralSettings, ReviewReferralRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { MAX_REWARD_PERCENT, REFERRAL_LIMITS as LIMITS } from '../config/referralConfig.ts';
import { ADMIN_REFERRAL_FILTERS, REFERRAL_STATUSES } from '../models/Referral.ts';
import { QUALIFYING_STATUSES, REWARD_TYPES } from '../models/ReferralSettings.ts';
import { choice, email, idInUrl, lineOfText, paging, searchText } from './commonValidator.ts';

// POST /api/v1/referrals/invite
export const inviteFriendRequest = { body: z.strictObject({ email }) satisfies z.ZodType<InviteFriendRequest> };

// GET /api/v1/referrals/validate/:code   What can't be a code becomes '', which is answered like an unknown one.
export const validateReferralRequest = {
  params: z.object({
    code: z.string().transform((v) => {
      const code = v.trim().toUpperCase();
      return /^[A-Z0-9]{6,20}$/.test(code) ? code : '';
    }),
  }),
};

// Sent with a sign-up. One that isn't valid is ignored (services/referrals.ts): the account matters more.
export const referralToken = z.string('referralToken must be text').max(500, 'referralToken is too long').optional();

const HISTORY_FILTERS = ['all', ...REFERRAL_STATUSES] as const satisfies readonly ReferralFilter[];

// GET /api/v1/referrals/history
export const referralHistoryRequest = { query: z.object({ status: choice('status', HISTORY_FILTERS, 'all'), ...paging(10) }) };

// ---------- Admin ----------

// GET /api/v1/admin/referrals
export const listReferralsRequest = { query: z.object({ status: choice('status', ADMIN_REFERRAL_FILTERS, 'all'), search: searchText, ...paging(20) }) };

// PATCH /api/v1/admin/referrals/:id
export const reviewReferralRequest = {
  params: z.object({ id: idInUrl('Referral not found', 'NOT_FOUND', 404) }),
  body: z.strictObject({
    action: z.enum(['approve', 'cancel'], 'action must be approve or cancel'),
    note: lineOfText('Note', { max: 300 }).default(''),
  }) satisfies z.ZodType<ReviewReferralRequest>,
};

/** The form sends real numbers; "10" as text is refused. */
const limited = ({ min, max, label }: { min: number; max: number; label: string }) => {
  const message = `${label} must be a whole number from ${min.toLocaleString('en-IN')} to ${max.toLocaleString('en-IN')}`;
  return z.number(message).int(message).min(min, message).max(max, message);
};

const reward = z
  .strictObject({
    type: z.enum(REWARD_TYPES, 'Choose a percentage or a fixed amount'),
    value: limited(LIMITS.value),
    maxDiscount: limited(LIMITS.maxDiscount).nullable(),
    minPurchase: limited(LIMITS.minPurchase),
  })
  .refine((r) => r.type !== 'percentage' || r.value <= MAX_REWARD_PERCENT, { error: `A percentage can be at most ${MAX_REWARD_PERCENT}`, path: ['value'] })
  // A fixed amount is its own maximum.
  .transform((r): ReferralReward => ({ ...r, maxDiscount: r.type === 'fixed' ? null : r.maxDiscount }));

// PUT /api/v1/admin/referrals/settings
export const referralSettingsRequest = {
  body: z.strictObject({
    enabled: z.boolean('Choose whether customers can refer friends'),
    dailyInviteLimit: limited(LIMITS.dailyInviteLimit),
    invitesPerEmail: limited(LIMITS.invitesPerEmail),
    inviteWindowDays: limited(LIMITS.inviteWindowDays),
    attributionDays: limited(LIMITS.attributionDays),
    referrerReward: reward,
    friendReward: reward,
    minQualifyingPurchase: limited(LIMITS.minQualifyingPurchase),
    qualifyingStatus: z.enum(QUALIFYING_STATUSES, 'Choose how far the order has to be'),
    couponValidityDays: limited(LIMITS.couponValidityDays),
  }) satisfies z.ZodType<ReferralSettings>,
};
