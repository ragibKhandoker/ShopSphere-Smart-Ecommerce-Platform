// Listing moderation (docs/LISTING_MODERATION.md). Admins: the queue, reviews, rules, analytics and the audit trail.
// Sellers: where their own listings stand; editing a listing submits it again, and a held one can be resubmitted.
import type {
  CopiedPhotoDecision,
  CopiedPhotoDecisionRequest,
  CopiedPhotoDecisionResponse,
  CopiedPhotoDetailResponse,
  CopiedPhotoListResponse,
  CopiedPhotoQuery,
  HashReprocessResponse,
  HashReprocessScope,
  ImageHashStatsResponse,
  ModerationAnalyticsResponse,
  ModerationAuditQuery,
  ModerationAuditResponse,
  ModerationDecisionResponse,
  ModerationListingResponse,
  ModerationPreviewRequest,
  ModerationPreviewResponse,
  ModerationQueueQuery,
  ModerationQueueResponse,
  ModerationRuleDeleteResponse,
  ModerationRuleRequest,
  ModerationRuleResponse,
  ModerationRulesQuery,
  ModerationRulesResponse,
  ModerationRuleUpdate,
  SellerModerationDetailResponse,
  SellerModerationListResponse,
  PhotoCheckRequest,
  PhotoCheckResponse,
  SellerModerationQuery,
  ModerationJobActionResponse,
  ModerationJobPriority,
  ModerationJobResponse,
  ModerationJobsQuery,
  ModerationJobsResponse,
  ModerationQueueStatsResponse,
  ModerationReviewRequest,
  ModerationReviewResponse,
  SellerModerationOverviewResponse,
  SellerResubmitResponse,
} from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

const BASE = '/admin/moderation';
const id = (value: string) => encodeURIComponent(value);

export type ListingDecision = 'approve' | 'reject' | 'request-changes' | 'escalate';

export const moderationApi = {
  queue: (query: ModerationQueueQuery, signal?: AbortSignal) => request<ModerationQueueResponse>(`${BASE}/queue${toQuery(query)}`, { signal }),
  listing: (productId: string, signal?: AbortSignal) => request<ModerationListingResponse>(`${BASE}/listings/${id(productId)}`, { signal }),
  decide: (productId: string, decision: ListingDecision, reason?: string) =>
    send<ModerationDecisionResponse>('POST', `${BASE}/listings/${id(productId)}/${decision}`, reason ? { reason } : {}),

  rules: (query: ModerationRulesQuery = {}, signal?: AbortSignal) => request<ModerationRulesResponse>(`${BASE}/rules${toQuery(query)}`, { signal }),
  createRule: (body: ModerationRuleRequest) => send<ModerationRuleResponse>('POST', `${BASE}/rules`, body),
  updateRule: (ruleId: string, body: ModerationRuleUpdate) => send<ModerationRuleResponse>('PATCH', `${BASE}/rules/${id(ruleId)}`, body),
  deleteRule: (ruleId: string) => send<ModerationRuleDeleteResponse>('DELETE', `${BASE}/rules/${id(ruleId)}`),
  preview: (body: ModerationPreviewRequest) => send<ModerationPreviewResponse>('POST', `${BASE}/rules/preview`, body),

  analytics: (days: number, signal?: AbortSignal) => request<ModerationAnalyticsResponse>(`${BASE}/analytics${toQuery({ days })}`, { signal }),
  auditLogs: (query: ModerationAuditQuery, signal?: AbortSignal) => request<ModerationAuditResponse>(`${BASE}/audit-logs${toQuery(query)}`, { signal }),

  // Copied-photo detection (docs/COPIED_PHOTOS.md).
  copiedPhotos: (query: CopiedPhotoQuery, signal?: AbortSignal) => request<CopiedPhotoListResponse>(`${BASE}/copied-images${toQuery(query)}`, { signal }),
  copiedPhoto: (matchId: string, signal?: AbortSignal) => request<CopiedPhotoDetailResponse>(`${BASE}/copied-images/${id(matchId)}`, { signal }),
  decidePhoto: (matchId: string, decision: CopiedPhotoDecision, body: CopiedPhotoDecisionRequest = {}) =>
    send<CopiedPhotoDecisionResponse>('POST', `${BASE}/copied-images/${id(matchId)}/${decision}`, body),
  hashStats: (signal?: AbortSignal) => request<ImageHashStatsResponse>(`${BASE}/image-hash-stats`, { signal }),
  reprocessHashes: (scope: HashReprocessScope) => send<HashReprocessResponse>('POST', `${BASE}/reprocess-image-hashes`, { scope }),
};

/** The AI Product Moderation Center (docs/AI_MODERATION_QUEUE.md): the job queue, results and reviews. */
export const moderationJobsApi = {
  jobs: (query: ModerationJobsQuery, signal?: AbortSignal) => request<ModerationJobsResponse>(`${BASE}/jobs${toQuery(query)}`, { signal }),
  job: (jobId: string, signal?: AbortSignal) => request<ModerationJobResponse>(`${BASE}/jobs/${id(jobId)}`, { signal }),
  stats: (signal?: AbortSignal) => request<ModerationQueueStatsResponse>(`${BASE}/queue/stats`, { signal }),
  retry: (jobId: string, reason: string, priority?: ModerationJobPriority) => send<ModerationJobActionResponse>('POST', `${BASE}/jobs/${id(jobId)}/retry`, { reason, ...(priority && { priority }) }),
  cancel: (jobId: string, reason: string) => send<ModerationJobActionResponse>('POST', `${BASE}/jobs/${id(jobId)}/cancel`, { reason }),
  reanalyze: (productId: string, reason: string, priority?: ModerationJobPriority) =>
    send<ModerationJobActionResponse>('POST', `${BASE}/listings/${id(productId)}/reanalyze`, { reason, ...(priority && { priority }) }),
  review: (productId: string, body: ModerationReviewRequest) => send<ModerationReviewResponse>('PATCH', `${BASE}/listings/${id(productId)}/review`, body),
};

/** Checks a photo link against the catalogue before it is saved. Hashes are made on the server, never here. */
export const photoCheckApi = {
  check: (body: PhotoCheckRequest) => send<PhotoCheckResponse>('POST', '/products/images/check-duplicates', body),
};

export const sellerModerationApi = {
  listings: (query: SellerModerationQuery = {}, signal?: AbortSignal) => request<SellerModerationListResponse>(`/seller/moderation/listings${toQuery(query)}`, { signal }),
  listing: (productId: string, signal?: AbortSignal) => request<SellerModerationDetailResponse>(`/seller/moderation/listings/${id(productId)}`, { signal }),
  overview: (signal?: AbortSignal) => request<SellerModerationOverviewResponse>('/seller/moderation/overview', { signal }),
  resubmit: (productId: string, note?: string) => send<SellerResubmitResponse>('POST', `/seller/moderation/listings/${id(productId)}/resubmit`, note ? { note } : {}),
};
