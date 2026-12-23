// Automatic listing moderation (docs/LISTING_MODERATION.md), from the environment with safe defaults.
// Read on every use, so tests and a restart-free change of the environment both work.

const intFromEnv = (name: string, fallback: number, min: number, max: number) => {
  const n = Number(process.env[name]);
  return process.env[name]?.trim() && Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

const numberFromEnv = (name: string, fallback: number, min: number, max: number) => {
  const raw = process.env[name];
  const n = Number(raw);
  return raw?.trim() && Number.isFinite(n) && n >= min && n <= max ? n : fallback;
};

export type ModerationProviderName = 'none' | 'openai';

export const listingModerationConfig = () => {
  const provider = (process.env.LISTING_MODERATION_PROVIDER?.trim().toLowerCase() || 'none') as ModerationProviderName;
  const apiKey = process.env.OPENAI_API_KEY?.trim() ?? '';
  return {
    /** false: listings are published as before, without checks (existing statuses stay as they are). */
    enabled: process.env.LISTING_MODERATION_ENABLED !== 'false',
    /** The optional AI provider for text (and images). 'none': the deterministic rules only. */
    provider: provider === 'openai' && apiKey ? ('openai' as const) : ('none' as const),
    /** Asked for, but can't be used (no OPENAI_API_KEY): shown on the dashboard. */
    providerMisconfigured: provider === 'openai' && !apiKey,
    apiKey,
    baseUrl: (process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    model: process.env.LISTING_MODERATION_MODEL?.trim() || 'omni-moderation-latest',
    timeoutMs: intFromEnv('LISTING_MODERATION_TIMEOUT_MS', 8000, 500, 60_000),
    /** Tries of the provider before giving up (the listing then goes to review if it's risky). */
    maxRetries: intFromEnv('LISTING_MODERATION_MAX_RETRIES', 3, 0, 10),
    /** A listing whose risk score (0-100) is above this is held for review even when no single rule asks for it. */
    autoApproveThreshold: intFromEnv('LISTING_MODERATION_AUTO_APPROVE_THRESHOLD', 40, 1, 100),
    /**
     * false: there is nobody to review, so medium findings ("flag") are published with a warning. Rules asking for
     * review or rejection still apply: a high-risk listing is never published automatically.
     */
    manualReviewEnabled: process.env.LISTING_MODERATION_MANUAL_REVIEW_ENABLED !== 'false',
    /** Send product photos to the provider too (needs a provider). */
    imageCheckEnabled: process.env.LISTING_MODERATION_IMAGE_CHECK_ENABLED === 'true',
    /** Photos sent per check, and the largest local photo read (bytes). */
    maxImages: intFromEnv('LISTING_MODERATION_MAX_IMAGES', 4, 1, 10),
    maxImageBytes: intFromEnv('LISTING_MODERATION_MAX_IMAGE_BYTES', 4 * 1024 * 1024, 100_000, 20 * 1024 * 1024),
    /** Background worker: how often it looks for listings to check, and how long one may hold a listing. */
    pollMs: intFromEnv('LISTING_MODERATION_POLL_MS', 5000, 500, 600_000),
    lockMs: intFromEnv('LISTING_MODERATION_LOCK_MS', 60_000, 5000, 600_000),
    batch: intFromEnv('LISTING_MODERATION_WORKER_BATCH', 5, 1, 50),
    /** Duplicate listings: how alike two of a seller's listings must be (0-1). */
    duplicateSimilarity: numberFromEnv('LISTING_MODERATION_DUPLICATE_SIMILARITY', 0.85, 0.5, 1),
  };
};
