// The Smart search evaluation suite (docs/ASSISTANT_EVALUATION.md), from the environment with safe defaults.
// Read on every use, so tests and a restart-free change of the environment both work.

const intFromEnv = (name: string, fallback: number, min: number, max: number) => {
  const n = Number(process.env[name]);
  return process.env[name]?.trim() && Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

const numberFromEnv = (name: string, fallback: number, min: number, max: number) => {
  const raw = process.env[name];
  const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
};

export const assistantEvaluationConfig = () => ({
  /** false: the admin pages say so and nothing can be run. Shopper search is never affected either way. */
  enabled: process.env.ASSISTANT_EVALUATION_ENABLED !== 'false',
  /** Runs queued or running at the same time, over every server. */
  maxConcurrentRuns: intFromEnv('ASSISTANT_EVALUATION_MAX_CONCURRENT_RUNS', 1, 1, 10),
  /** The K of pass/fail, F1@K and hit rate when a run doesn't choose one. */
  defaultK: intFromEnv('ASSISTANT_EVALUATION_DEFAULT_K', 5, 1, 10),
  /** A metric that got worse than the baseline by more than this share (0.05 = 5 % relative) is a regression. */
  regressionThreshold: numberFromEnv('ASSISTANT_EVALUATION_REGRESSION_THRESHOLD', 0.05, 0, 1),
  /** Cases one run may take (× strategies is the number of searches). */
  maxCasesPerRun: intFromEnv('ASSISTANT_EVALUATION_MAX_CASES_PER_RUN', 200, 1, 5000),
  /** Pause between two searches of a run (ms), so a run never crowds out shoppers' searches. */
  caseDelayMs: intFromEnv('ASSISTANT_EVALUATION_CASE_DELAY_MS', 150, 0, 60_000),
  /** Performance targets a run is checked against (violations are listed in its report; they aren't failures). */
  thresholds: {
    maxAvgLatencyMs: intFromEnv('ASSISTANT_EVALUATION_MAX_AVG_LATENCY_MS', 1000, 1, 600_000),
    maxP95LatencyMs: intFromEnv('ASSISTANT_EVALUATION_MAX_P95_LATENCY_MS', 2000, 1, 600_000),
    maxErrorRate: numberFromEnv('ASSISTANT_EVALUATION_MAX_ERROR_RATE', 0.01, 0, 1),
  },
  /** How often the worker looks for queued runs (ms); a new run is also started at once. */
  pollMs: intFromEnv('ASSISTANT_EVALUATION_POLL_MS', 10_000, 1000, 600_000),
  /** A running run whose server stopped answering for this long (ms) is marked failed. */
  staleMs: intFromEnv('ASSISTANT_EVALUATION_STALE_MS', 120_000, 10_000, 3_600_000),
});

export type AssistantEvaluationConfig = ReturnType<typeof assistantEvaluationConfig>;
