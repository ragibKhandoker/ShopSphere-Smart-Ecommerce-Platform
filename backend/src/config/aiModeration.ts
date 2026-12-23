// The AI product review and the moderation job queue (docs/AI_MODERATION_QUEUE.md), from the environment with safe
// defaults. Read on every use, so tests and a restart-free change of the environment both work.

const intFromEnv = (name: string, fallback: number, min: number, max: number) => {
  const n = Number(process.env[name]);
  return process.env[name]?.trim() && Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

const numberFromEnv = (name: string, fallback: number, min: number, max: number) => {
  const raw = process.env[name];
  const n = Number(raw);
  return raw?.trim() && Number.isFinite(n) && n >= min && n <= max ? n : fallback;
};

export type AiReviewProviderName = 'none' | 'anthropic';
export type AiReviewEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';
const EFFORTS: AiReviewEffort[] = ['low', 'medium', 'high', 'xhigh', 'max'];

export const aiModerationConfig = () => {
  // Off until MODERATION_AI_PROVIDER=anthropic is set: an Anthropic key already used by the assistant doesn't start
  // paid listing reviews on its own.
  const asked = process.env.MODERATION_AI_PROVIDER?.trim().toLowerCase() || 'none';
  const provider: AiReviewProviderName = asked === 'anthropic' ? 'anthropic' : 'none';
  const effort = process.env.MODERATION_AI_EFFORT?.trim().toLowerCase() as AiReviewEffort;
  const medium = intFromEnv('MODERATION_RISK_MEDIUM', 25, 1, 98);
  const high = Math.max(medium + 1, intFromEnv('MODERATION_RISK_HIGH', 50, 2, 99));
  const critical = Math.max(high + 1, intFromEnv('MODERATION_RISK_CRITICAL', 75, 3, 100));
  return {
    /** The AI review of listings: 'anthropic' (Claude, ANTHROPIC_API_KEY or `ant auth login`) or 'none' (rules only). */
    provider,
    enabled: provider !== 'none',
    model: process.env.MODERATION_AI_MODEL?.trim() || 'claude-opus-5-5',
    effort: EFFORTS.includes(effort) ? effort : ('medium' as const),
    /** One review call; a timeout counts as a temporary failure (retried with backoff). */
    timeoutMs: intFromEnv('MODERATION_AI_TIMEOUT_MS', 45_000, 5000, 300_000),
    maxTokens: intFromEnv('MODERATION_AI_MAX_TOKENS', 4000, 1000, 32_000),
    /** Tries of the review before the check gives up on it (the listing then waits for an admin). */
    maxRetries: intFromEnv('MODERATION_AI_MAX_RETRIES', 3, 0, 10),
    /** Show the model the product photos (vision). */
    images: process.env.MODERATION_AI_IMAGES !== 'false',
    /**
     * true: a listing is never approved without its AI review; a review that keeps failing sends it to an admin.
     * false: the rules alone decide when the review fails (a risky listing still goes to an admin).
     */
    required: process.env.MODERATION_AI_REQUIRED !== 'false',
    /** Server-side refusal fallbacks: when the model declines, the API answers with a fallback model in the same call. */
    fallbacks: process.env.MODERATION_AI_FALLBACKS !== 'off',
    /** For the cost estimate (USD per million tokens). */
    inputCostPerMTok: numberFromEnv('MODERATION_AI_INPUT_COST_PER_MTOK', 4, 0, 1000),
    outputCostPerMTok: numberFromEnv('MODERATION_AI_OUTPUT_COST_PER_MTOK', 20, 0, 1000),
    /** An earlier review of exactly the same content is reused for this many days. */
    cacheDays: intFromEnv('MODERATION_AI_CACHE_DAYS', 30, 0, 365),

    /** Unified risk score thresholds (0-100): LOW below medium, CRITICAL from critical. */
    thresholds: { medium, high, critical },
    /** How much each signal counts in the unified score (0-2; 1 = as found). */
    weights: {
      rules: numberFromEnv('MODERATION_WEIGHT_RULES', 1, 0, 2),
      ai: numberFromEnv('MODERATION_WEIGHT_AI', 1, 0, 2),
      photos: numberFromEnv('MODERATION_WEIGHT_PHOTOS', 1, 0, 2),
      price: numberFromEnv('MODERATION_WEIGHT_PRICE', 1, 0, 2),
    },

    /** Tries of a job that keeps crashing (not the AI's temporary errors) before it is marked FAILED. */
    jobMaxAttempts: intFromEnv('MODERATION_JOB_MAX_ATTEMPTS', 5, 1, 20),
    /** Admin alerts: more queued jobs than this, a job queued longer than this, this many AI failures in an hour. */
    backlogAlert: intFromEnv('MODERATION_BACKLOG_ALERT', 50, 1, 100_000),
    stuckMinutes: intFromEnv('MODERATION_STUCK_MINUTES', 15, 1, 24 * 60),
    aiFailureAlert: intFromEnv('MODERATION_AI_FAILURE_ALERT', 5, 1, 10_000),
    /** How often the queue monitor looks (and the heartbeat is written). */
    monitorMs: intFromEnv('MODERATION_MONITOR_MS', 60_000, 5000, 3_600_000),
    /** A seller may send an unchanged listing for another check once in this many minutes. */
    resubmitCooldownMinutes: intFromEnv('MODERATION_RESUBMIT_COOLDOWN_MINUTES', 10, 0, 24 * 60),
  };
};

export type AiModerationConfig = ReturnType<typeof aiModerationConfig>;
