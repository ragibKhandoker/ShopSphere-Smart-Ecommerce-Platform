import type { FailedSearchKind, SearchAnalyticsRange, SearchFeedbackRating, SearchFeedbackReason, SearchFeedbackRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { FEEDBACK_REASONS } from '../models/SearchFeedback.ts';
import { COMMENT_MAX } from '../services/searchAnalytics/feedback.ts';
import { dayOf, DAY_MS } from '../utils/days.ts';
import { choice, optionalInUrl, paging } from './commonValidator.ts';

// POST /api/v1/search/feedback and GET /api/v1/admin/search-analytics/* (docs/SEARCH_ANALYTICS.md).

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const POSITIVE_REASONS: readonly SearchFeedbackReason[] = ['relevant', 'found_it', 'other'];
const NEGATIVE_REASONS: readonly SearchFeedbackReason[] = ['not_relevant', 'not_found', 'too_many_unrelated', 'inaccurate', 'other'];

// POST /api/v1/search/feedback   { searchId, rating, reason?, comment? }
export const searchFeedbackRequest = {
  body: z
    .strictObject({
      searchId: z.string('searchId is required').trim().toLowerCase().regex(UUID_RE, 'searchId is not a search id'),
      rating: z.enum(['positive', 'negative'] as const satisfies readonly SearchFeedbackRating[], 'rating must be positive or negative'),
      reason: z.enum(FEEDBACK_REASONS, `reason must be one of: ${FEEDBACK_REASONS.join(', ')}`).optional(),
      // Cleaned (HTML, emails, phone numbers) by services/searchAnalytics/feedback.ts cleanComment before it is kept.
      comment: z.string('comment must be a text').max(COMMENT_MAX * 2, `comment can be at most ${COMMENT_MAX} characters`).optional(),
    })
    .refine((b) => !b.reason || (b.rating === 'positive' ? POSITIVE_REASONS : NEGATIVE_REASONS).includes(b.reason), {
      message: 'That reason doesn’t go with this rating',
      path: ['reason'],
    }) satisfies z.ZodType<SearchFeedbackRequest>,
};

// ---------- Admin ----------

export const SEARCH_ANALYTICS_RANGES = ['24h', '7d', '30d', '90d', 'custom'] as const satisfies readonly SearchAnalyticsRange[];
export const FAILED_SEARCH_KINDS = ['zero_results', 'negative_feedback', 'fallback', 'slow'] as const satisfies readonly FailedSearchKind[];
export const MAX_CUSTOM_DAYS = 366;

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const day = (name: string) =>
  optionalInUrl(
    z
      .string(`${name} must be a date like 2026-12-31`)
      .regex(DAY_RE, `${name} must be a date like 2026-12-31`)
      .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), `${name} must be a real date`)
      .optional(),
  );

const windowFields = { range: choice('range', SEARCH_ANALYTICS_RANGES, '7d'), from: day('from'), to: day('to') };

type WindowFields = { range: SearchAnalyticsRange; from?: string; to?: string };

const checked = <S extends z.ZodType<WindowFields>>(schema: S) =>
  schema.superRefine((q, ctx) => {
    if (q.range !== 'custom') {
      if (q.from || q.to) ctx.addIssue({ code: 'custom', message: 'from and to are only for range=custom', path: [q.from ? 'from' : 'to'] });
      return;
    }
    if (!q.from || !q.to) {
      ctx.addIssue({ code: 'custom', message: 'A custom range needs both from and to', path: [q.from ? 'to' : 'from'] });
      return;
    }
    if (q.from > q.to) ctx.addIssue({ code: 'custom', message: 'The first day must not be after the last one', path: ['from'] });
    if (q.to > dayOf(Date.now())) ctx.addIssue({ code: 'custom', message: 'The last day can’t be in the future', path: ['to'] });
    const days = (Date.parse(`${q.to}T00:00:00Z`) - Date.parse(`${q.from}T00:00:00Z`)) / DAY_MS + 1;
    if (days > MAX_CUSTOM_DAYS) ctx.addIssue({ code: 'custom', message: `A custom range can be at most ${MAX_CUSTOM_DAYS} days`, path: ['from'] });
  });

// overview, trends, fallback-stats
export const searchAnalyticsRequest = { query: checked(z.strictObject(windowFields)) };
export type SearchAnalyticsFilters = z.output<typeof searchAnalyticsRequest.query>;

// popular-queries
export const popularQueriesRequest = { query: checked(z.strictObject({ ...windowFields, ...paging(20, 100) })) };

// failed-searches
export const failedSearchesRequest = {
  query: checked(z.strictObject({ ...windowFields, ...paging(20, 100), kind: choice('kind', FAILED_SEARCH_KINDS, 'zero_results') })),
};

// feedback
export const feedbackListRequest = {
  query: checked(z.strictObject({ ...windowFields, ...paging(20, 100), rating: optionalInUrl(z.enum(['positive', 'negative'], 'rating must be positive or negative').optional()) })),
};
