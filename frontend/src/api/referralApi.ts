// Refer a friend (/api/v1/referrals, /api/v1/admin/referrals; docs/REFERRALS.md).
import type {
  AdminReferralListResponse,
  AdminReferralQuery,
  AdminReferralStatsResponse,
  InviteFriendRequest,
  InviteFriendResponse,
  ReferralDashboardResponse,
  ReferralHistoryQuery,
  ReferralHistoryResponse,
  ReferralRewardsResponse,
  ReferralSettings,
  ReferralSettingsResponse,
  ReviewReferralRequest,
  ReviewReferralResponse,
  SaveReferralSettingsResponse,
  ValidateReferralResponse,
} from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

export const referralApi = {
  dashboard: () => request<ReferralDashboardResponse>('/referrals/dashboard'),
  invite: (email: string) => send<InviteFriendResponse>('POST', '/referrals/invite', { email } satisfies InviteFriendRequest),
  history: (params: ReferralHistoryQuery) => request<ReferralHistoryResponse>(`/referrals/history${toQuery(params)}`),
  rewards: () => request<ReferralRewardsResponse>('/referrals/rewards'),

  /** Public: is the code of this link valid? */
  validate: (code: string) => request<ValidateReferralResponse>(`/referrals/validate/${encodeURIComponent(code)}`),

  // ---------- Admin ----------
  all: (params: AdminReferralQuery) => request<AdminReferralListResponse>(`/admin/referrals${toQuery(params)}`),
  stats: () => request<AdminReferralStatsResponse>('/admin/referrals/stats'),
  settings: () => request<ReferralSettingsResponse>('/admin/referrals/settings'),
  saveSettings: (settings: ReferralSettings) => send<SaveReferralSettingsResponse>('PUT', '/admin/referrals/settings', settings),
  review: (id: string, review: ReviewReferralRequest) => send<ReviewReferralResponse>('PATCH', `/admin/referrals/${id}`, review),
};
