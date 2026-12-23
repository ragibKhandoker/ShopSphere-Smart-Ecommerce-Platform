import type {
  ModerationJobActionResponse,
  ModerationJobResponse,
  ModerationJobsResponse,
  ModerationQueueStatsResponse,
  ModerationReviewResponse,
  SellerModerationOverviewResponse,
  SellerResubmitResponse,
} from '@shopsphere/shared';
import type { Request } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { audit } from '../services/auditLog.ts';
import {
  REVIEW_MESSAGES,
  cancelJob,
  jobDetail,
  listJobs,
  queueStats,
  reanalyzeListing,
  resubmitListing,
  retryJob,
  reviewListing,
  sellerOverview,
  type JobActionOutcome,
} from '../services/listingModeration/moderationCenter.service.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { cancelJobRequest, jobActionRequest, jobRequest, jobsRequest, reanalyzeRequest, resubmitRequest, reviewRequest } from '../validators/moderationJobValidator.ts';

// The AI Product Moderation Center (docs/AI_MODERATION_QUEUE.md): /api/v1/admin/moderation/jobs, /queue/stats,
// /listings/:productId/review and /reanalyze; and sellers' /api/v1/seller/moderation/overview and /resubmit.

const me = (req: Request) => (req as Request & { user: { id: string } }).user.id;

/** The answer for an action that couldn't be done. */
const refuse = (res: Reply<never>, out: Exclude<JobActionOutcome, { ok: true }>) => {
  switch (out.why) {
    case 'job_not_found':
      return fail(res, 404, 'MODERATION_JOB_NOT_FOUND', 'Moderation job not found');
    case 'not_found':
      return fail(res, 404, 'MODERATION_LISTING_NOT_FOUND', 'Listing not found');
    case 'no_seller':
      return fail(res, 409, 'CONFLICT', 'Only sellers’ listings are moderated.');
    case 'queued':
      return fail(res, 409, 'MODERATION_JOB_CONFLICT', 'A check of this listing is already queued or running.');
    case 'bad_state':
      return fail(res, 409, 'MODERATION_JOB_CONFLICT', 'The job can’t do that in its current state. Reload it to see where it stands.');
    default:
      return fail(res, 409, 'MODERATION_STATE_CHANGED', 'The listing changed a moment ago. Reload it and try again.');
  }
};

// ---------- Admin ----------

export const getJobs = async (req: Request, res: Reply<ModerationJobsResponse>) => {
  const q = validated(req, jobsRequest).query;
  res.json({ success: true, ...(await listJobs(q)) });
};

export const getJob = async (req: Request, res: Reply<ModerationJobResponse>) => {
  const { jobId } = validated(req, jobRequest).params;
  const detail = await jobDetail(jobId);
  if (!detail) return fail(res, 404, 'MODERATION_JOB_NOT_FOUND', 'Moderation job not found');
  res.json({ success: true, detail });
};

export const getQueueStats = async (_req: Request, res: Reply<ModerationQueueStatsResponse>) => {
  res.json({ success: true, stats: await queueStats() });
};

export const retryModerationJob = async (req: Request, res: Reply<ModerationJobActionResponse>) => {
  const { params, body } = validated(req, jobActionRequest);
  const out = await retryJob(params.jobId, body.reason, me(req), body.priority);
  if (!out.ok) return refuse(res, out);
  audit(req, { action: 'moderation_job.retried', category: 'business', description: `Moderation job retried: ${params.jobId}`, resourceType: 'product', resourceId: out.job.productId, metadata: { jobId: params.jobId, newJobId: out.job.jobId, reason: body.reason } });
  res.json({ success: true, job: out.job, message: 'Queued again. The listing will be checked in a moment.' });
};

export const cancelModerationJob = async (req: Request, res: Reply<ModerationJobActionResponse>) => {
  const { params, body } = validated(req, cancelJobRequest);
  const out = await cancelJob(params.jobId, body.reason, me(req));
  if (!out.ok) return refuse(res, out);
  audit(req, { action: 'moderation_job.cancelled', category: 'business', description: `Moderation job cancelled: ${params.jobId}`, resourceType: 'product', resourceId: out.job.productId, metadata: { jobId: params.jobId, reason: body.reason } });
  res.json({ success: true, job: out.job, message: 'Job cancelled. A listing that was waiting for it now waits for an admin’s review.' });
};

export const reanalyzeModerationListing = async (req: Request, res: Reply<ModerationJobActionResponse>) => {
  const { params, body } = validated(req, reanalyzeRequest);
  const out = await reanalyzeListing(params.productId, body.reason, me(req), body.priority);
  if (!out.ok) return refuse(res, out);
  audit(req, { action: 'listing.reanalyzed', category: 'business', description: `Listing re-analyzed: ${params.productId}`, resourceType: 'product', resourceId: params.productId, metadata: { jobId: out.job.jobId, priority: out.job.priority, reason: body.reason } });
  res.json({ success: true, job: out.job, message: 'Re-analysis queued. The AI review reads the listing afresh.' });
};

export const reviewModerationListing = async (req: Request, res: Reply<ModerationReviewResponse>) => {
  const { params, body } = validated(req, reviewRequest);
  const out = await reviewListing(params.productId, body.action, body.reason, me(req));
  if (!out.ok) {
    if (out.why === 'not_found') return fail(res, 404, 'MODERATION_LISTING_NOT_FOUND', 'Listing not found');
    if (out.why === 'no_seller') return fail(res, 409, 'CONFLICT', 'Only sellers’ listings are moderated.');
    return fail(res, 409, 'MODERATION_STATE_CHANGED', 'This listing was checked or decided a moment ago. Reload it to see its current state.');
  }
  audit(req, {
    action: 'listing.reviewed',
    category: 'business',
    ...((body.action === 'reject' || body.action === 'suspend') && { status: 'WARNING', severity: 'low' }),
    description: `Listing reviewed (${body.action.replace('_', ' ')}): ${params.productId}`,
    resourceType: 'product',
    resourceId: params.productId,
    metadata: { action: body.action, previousStatus: out.previous, newStatus: out.status },
  });
  res.json({ success: true, status: out.status, message: REVIEW_MESSAGES[body.action] });
};

// ---------- Sellers ----------

export const getSellerOverview = async (req: Request, res: Reply<SellerModerationOverviewResponse>) => {
  res.json({ success: true, ...(await sellerOverview(me(req))) });
};

export const resubmitSellerListing = async (req: Request, res: Reply<SellerResubmitResponse>) => {
  const { params, body } = validated(req, resubmitRequest);
  const out = await resubmitListing(me(req), params.productId, body.note ?? '');
  if (!out.ok) {
    if (out.why === 'not_found') return fail(res, 404, 'MODERATION_LISTING_NOT_FOUND', 'Listing not found');
    if (out.why === 'too_soon') return fail(res, 409, 'MODERATION_RESUBMIT_NOT_ALLOWED', 'You sent this listing for another check a few minutes ago. Please wait a little before trying again.');
    if (out.why === 'queued') return fail(res, 409, 'MODERATION_RESUBMIT_NOT_ALLOWED', 'This listing is being checked right now.');
    return fail(res, 409, 'MODERATION_RESUBMIT_NOT_ALLOWED', 'This listing can’t be sent for another check now. Edit it instead, or wait for the admin’s decision.');
  }
  res.json({ success: true, status: out.status, message: out.message });
};
