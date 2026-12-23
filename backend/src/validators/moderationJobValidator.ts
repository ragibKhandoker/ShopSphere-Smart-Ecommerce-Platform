import type { ModerationJobActionRequest, ModerationReanalyzeRequest, ModerationReviewRequest, ModerationStatus, SellerResubmitRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { JOB_PRIORITIES, JOB_STATUSES } from '../models/ModerationJob.ts';
import { MODERATION_CATEGORIES } from '../models/ModerationRule.ts';
import { dayInUrl, idInUrl, optionalInUrl, paging, refuseWith, searchText } from './commonValidator.ts';
import { listingRequest } from './listingModerationValidator.ts';

// The AI moderation job queue (docs/AI_MODERATION_QUEUE.md): /api/v1/admin/moderation/jobs, …/queue/stats,
// …/listings/:productId/(review|reanalyze) and /api/v1/seller/moderation/(overview|listings/:productId/resubmit).
// Strict: no request can send a score, a risk level or a status the server didn't decide.

const clean = (v: string) => v.replace(/[\p{Cc}\s]+/gu, ' ').trim();
const text = (name: string, max: number) => z.string(`${name} must be a text`).overwrite(clean).max(max, `${name} can be at most ${max} characters`);
const reason = text('reason', 1000).min(5, 'Give a reason of at least 5 characters (it is kept in the audit log)');

/** The statuses of models/Product.js MODERATION_STATUSES, typed. */
const MODERATION_STATUSES = ['checking', 'approved', 'flagged', 'pending_review', 'rejected', 'changes_requested', 'suspended'] as const satisfies readonly ModerationStatus[];

/** `${productId}:${rev}`, with `:${n}` for a re-analysis or retry. */
const JOB_ID_RE = /^[a-f0-9]{24}:[a-f0-9]{16}(?::\d{1,4})?$/;

export const jobRequest = {
  params: z.object({
    jobId: z
      .string('Moderation job not found')
      .toLowerCase()
      .refine((v) => JOB_ID_RE.test(v), { error: 'Moderation job not found', ...refuseWith('MODERATION_JOB_NOT_FOUND', 404) }),
  }),
};

export const jobsRequest = {
  query: z
    .strictObject({
      status: optionalInUrl(z.enum(JOB_STATUSES, `status must be one of: ${JOB_STATUSES.join(', ')}`).optional()),
      riskLevel: optionalInUrl(z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], 'riskLevel must be LOW, MEDIUM, HIGH or CRITICAL').optional()),
      moderationStatus: optionalInUrl(z.enum(MODERATION_STATUSES, 'Unknown moderation status').optional()),
      category: optionalInUrl(z.enum(MODERATION_CATEGORIES, 'Unknown detection category').optional()),
      product: optionalInUrl(idInUrl('product must be a product id', 'VALIDATION_ERROR').optional()),
      productCategory: optionalInUrl(text('productCategory', 100).optional()),
      seller: optionalInUrl(text('seller', 80).optional()),
      search: searchText,
      from: dayInUrl('from'),
      to: dayInUrl('to'),
      sort: optionalInUrl(z.enum(['risk', 'critical', 'oldest', 'newest', 'failed'], 'sort must be risk, critical, oldest, newest or failed').default('newest')),
      ...paging(20, 100),
    })
    .refine((q) => !q.from || !q.to || q.from <= q.to, { path: ['to'], message: '`to` must not be before `from`' })
    // Days are Bangladesh days (UTC+6), the whole of `to` included.
    .transform((q) => ({ ...q, from: q.from ? new Date(`${q.from}T00:00:00+06:00`) : undefined, to: q.to ? new Date(`${q.to}T23:59:59.999+06:00`) : undefined })),
};

export const jobActionRequest = {
  params: jobRequest.params,
  body: z.strictObject({ reason, priority: z.enum(JOB_PRIORITIES, 'priority must be high, normal or low').optional() }) satisfies z.ZodType<ModerationJobActionRequest>,
};

export const cancelJobRequest = {
  params: jobRequest.params,
  body: z.strictObject({ reason }) satisfies z.ZodType<ModerationJobActionRequest>,
};

export const reanalyzeRequest = {
  params: listingRequest.params,
  body: z.strictObject({ reason, priority: z.enum(JOB_PRIORITIES, 'priority must be high, normal or low').optional() }) satisfies z.ZodType<ModerationReanalyzeRequest>,
};

export const REVIEW_ACTIONS = ['approve', 'reject', 'request_changes', 'request_evidence', 'false_positive', 'suspend', 'note'] as const;

export const reviewRequest = {
  params: listingRequest.params,
  body: z.strictObject({
    action: z.enum(REVIEW_ACTIONS, `action must be one of: ${REVIEW_ACTIONS.join(', ')}`),
    reason: text('reason', 2000).min(5, 'Give a reason of at least 5 characters: the seller reads it (except for notes)'),
  }) satisfies z.ZodType<ModerationReviewRequest>,
};

// ---------- Sellers ----------

export const resubmitRequest = {
  params: z.object({ productId: idInUrl('Listing not found', 'MODERATION_LISTING_NOT_FOUND', 404) }),
  body: z.strictObject({ note: text('note', 500).optional() }).optional().default({}) satisfies z.ZodType<SellerResubmitRequest>,
};
