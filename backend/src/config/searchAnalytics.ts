// Search analytics and feedback (docs/SEARCH_ANALYTICS.md), from the environment with safe defaults.
// Read on every use, so tests and a restart-free change of the environment both work.

const intFromEnv = (name: string, fallback: number, min: number, max: number) => {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

export const searchAnalyticsConfig = () => ({
  /** SEARCH_ANALYTICS_ENABLED=false: no search events, no searchId, no feedback. Searching is the same. */
  enabled: process.env.SEARCH_ANALYTICS_ENABLED !== 'false',
  /** Days search events and feedback are kept; then MongoDB deletes them (TTL). */
  retentionDays: intFromEnv('SEARCH_ANALYTICS_RETENTION_DAYS', 90, 1, 730),
  /** Events are written in batches this often (ms), never while a shopper waits. */
  flushMs: intFromEnv('SEARCH_ANALYTICS_FLUSH_MS', 2000, 100, 60_000),
  /** Events kept waiting at most; past it the oldest are dropped (the database is down for a long time). */
  maxBuffer: intFromEnv('SEARCH_ANALYTICS_MAX_BUFFER', 5000, 10, 1_000_000),
  /** A search slower than this (ms) is listed under "slow searches". */
  slowMs: intFromEnv('SEARCH_SLOW_MS', 1500, 100, 120_000),
  /** Feedback can be given (and changed) for this many hours after the search. */
  feedbackWindowHours: intFromEnv('SEARCH_FEEDBACK_WINDOW_HOURS', 168, 1, 8760),
});

export type SearchAnalyticsConfig = ReturnType<typeof searchAnalyticsConfig>;
