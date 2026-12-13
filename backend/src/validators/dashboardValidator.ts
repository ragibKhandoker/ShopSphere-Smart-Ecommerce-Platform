import type { DashboardRange } from '@shopsphere/shared';

// Query checks for the admin dashboard. Unknown values are rejected (400), never guessed.

export const DASHBOARD_RANGES = ['7d', '30d', '90d', 'year'] as const satisfies readonly DashboardRange[];

const ALLOWED_PARAMS = new Set(['range']);

export const validateDashboardQuery = (query: Record<string, unknown>) => {
  const errors: Record<string, string> = {};

  const unknown = Object.keys(query).filter((key) => !ALLOWED_PARAMS.has(key));
  if (unknown.length) errors.query = `Unknown filter: ${unknown.join(', ')}`;

  // ?range=7d&range=30d arrives as an array: not allowed.
  const raw = query.range ?? '30d';
  if (typeof raw !== 'string' || !(DASHBOARD_RANGES as readonly string[]).includes(raw)) {
    errors.range = `range must be one of: ${DASHBOARD_RANGES.join(', ')}`;
  }

  return { range: raw as DashboardRange, errors };
};
