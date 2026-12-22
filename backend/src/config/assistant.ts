// The shopping assistant's settings (docs/AI_TOOL_BASED_ANSWERS.md), all from the environment with safe defaults.
// Read on every use, so tests and a restart-free change of the environment both work.
//
// Credentials for Claude: ANTHROPIC_API_KEY on servers. On a developer's own machine `ant auth login` works too:
// the Anthropic SDK finds that sign-in by itself.

const intFromEnv = (name: string, fallback: number, min: number, max: number) => {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type AssistantEffort = (typeof EFFORTS)[number];

export const assistantConfig = () => ({
  /** ASSISTANT_ENABLED=false turns the assistant off: the chat button disappears and the API answers 503. */
  enabled: process.env.ASSISTANT_ENABLED !== 'false',
  /** The Claude model. Claude Opus 5.5 unless ASSISTANT_MODEL names another. */
  model: process.env.ASSISTANT_MODEL?.trim() || 'claude-opus-5-5',
  /** How hard the model thinks: low is quick and cheap, high is thorough. Medium suits shopping questions. */
  effort: (EFFORTS as readonly string[]).includes(process.env.ASSISTANT_EFFORT ?? '') ? (process.env.ASSISTANT_EFFORT as AssistantEffort) : 'medium',
  /** The longest answer, in tokens. */
  maxTokens: intFromEnv('ASSISTANT_MAX_TOKENS', 16000, 1024, 64000),
  /** How many rounds of tool calls one answer may take before the assistant has to answer with what it has. */
  maxToolRounds: intFromEnv('ASSISTANT_MAX_TOOL_ROUNDS', 6, 1, 12),
  /** At most this many tool calls in one round; more are refused, so one question can't flood the database. */
  maxToolsPerRound: intFromEnv('ASSISTANT_MAX_TOOLS_PER_ROUND', 6, 1, 12),
  /** One tool call may take this long (ms) before it is given up as TIMEOUT. */
  toolTimeoutMs: intFromEnv('ASSISTANT_TOOL_TIMEOUT_MS', 8000, 500, 60_000),
  /** One call to Claude may take this long (ms). */
  modelTimeoutMs: intFromEnv('ASSISTANT_MODEL_TIMEOUT_MS', 90_000, 5000, 600_000),
  /** The whole answer, all rounds together (ms). */
  turnTimeoutMs: intFromEnv('ASSISTANT_TURN_TIMEOUT_MS', 180_000, 10_000, 900_000),
  /** The longest message a customer can send, in characters. */
  maxMessageLength: intFromEnv('ASSISTANT_MAX_MESSAGE_LENGTH', 1000, 100, 4000),
  /** How many earlier messages of the conversation go with a new question. */
  historyMessages: intFromEnv('ASSISTANT_HISTORY_MESSAGES', 12, 0, 50),
  /** Days a conversation is kept after its last message; then MongoDB deletes it (TTL index). */
  retentionDays: intFromEnv('ASSISTANT_RETENTION_DAYS', 30, 1, 365),
  /** Days the tool usage records behind Admin > AI assistant are kept. They hold no message text. */
  analyticsRetentionDays: intFromEnv('ASSISTANT_ANALYTICS_RETENTION_DAYS', 90, 7, 730),
  /** Seconds public catalogue and help answers are reused for the same question. */
  cacheSeconds: intFromEnv('ASSISTANT_CACHE_SECONDS', 60, 0, 3600),
  /**
   * Server-side refusal fallbacks: when the model declines, the API answers with a fallback model in the same call.
   * ASSISTANT_FALLBACKS=off turns them off.
   */
  fallbacks: process.env.ASSISTANT_FALLBACKS !== 'off',
});

export type AssistantConfig = ReturnType<typeof assistantConfig>;

/** What the chat offers to ask when it opens. */
export const ASSISTANT_SUGGESTIONS = [
  'Show me phones under 30,000 taka',
  'Compare two laptops for me',
  'What is your return policy?',
  'Where is my last order?',
  'আমার অর্ডারটা কি বাতিল করা যাবে?',
  'Free delivery kokhon pabo?',
];
