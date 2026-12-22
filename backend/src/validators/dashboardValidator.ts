import type { DashboardRange } from '@shopsphere/shared';
import * as z from 'zod';

export const DASHBOARD_RANGES = ['7d', '30d', '90d', 'year'] as const satisfies readonly DashboardRange[];

// GET /api/v1/admin/dashboard/stats
// Strict: a filter the dashboard doesn't know is refused, so nobody reads numbers for the wrong question.
export const dashboardStatsRequest = {
  query: z.strictObject({
    range: z.enum(DASHBOARD_RANGES, `range must be one of: ${DASHBOARD_RANGES.join(', ')}`).default('30d'),
  }),
};
