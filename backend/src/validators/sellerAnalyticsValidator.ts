import type { AnalyticsRange, TopProductSort } from '@shopsphere/shared';
import * as z from 'zod';
import { MAX_CUSTOM_DAYS } from '../services/sellerAnalytics.ts';
import { dayOf, DAY_MS } from '../utils/days.ts';
import { choice, optionalInUrl } from './commonValidator.ts';

// GET /api/seller/analytics/* (docs/SELLER_ANALYTICS.md). Whose analytics they are comes only from the access token:
// there is no seller id to send. Strict: a filter the page doesn't know is refused.

export const ANALYTICS_RANGES = ['today', 'yesterday', '7d', '30d', '90d', 'this_month', 'last_month', 'this_year', 'custom'] as const satisfies readonly AnalyticsRange[];
export const TOP_PRODUCT_SORTS = ['revenue', 'units', 'orders'] as const satisfies readonly TopProductSort[];

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const day = (name: string) =>
  optionalInUrl(
    z
      .string(`${name} must be a date like 2026-12-31`)
      .regex(DAY_RE, `${name} must be a date like 2026-12-31`)
      .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), `${name} must be a real date`)
      .optional(),
  );

const fields = {
  range: choice('range', ANALYTICS_RANGES, '30d'),
  from: day('from'),
  to: day('to'),
};

type Fields = { range: AnalyticsRange; from?: string; to?: string };

const checked = <S extends z.ZodType<Fields>>(schema: S) =>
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

// overview, sales, orders, financial-breakdown, recent-orders
export const analyticsRequest = { query: checked(z.strictObject(fields)) };
export type AnalyticsFilters = z.output<typeof analyticsRequest.query>;

// top-products
export const topProductsRequest = { query: checked(z.strictObject({ ...fields, sort: choice('sort', TOP_PRODUCT_SORTS, 'revenue') })) };
