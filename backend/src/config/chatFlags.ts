// "Flagged by System" (docs/FLAGGED_CHATS.md): the parts that come from the environment. Thresholds, rules and
// retention are settings a super admin changes on the page (models/ChatFlagSettings.ts).

const intFromEnv = (name: string, fallback: number, min: number, max: number) => {
  const n = Number(process.env[name]);
  return process.env[name]?.trim() && Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

export type ChatFlagAiMode = 'off' | 'borderline' | 'all';

export const chatFlagConfig = () => {
  const mode = process.env.CHAT_FLAG_AI?.trim().toLowerCase();
  return {
    /**
     * The AI check of messages. Off until it is asked for, as it sends the message to the AI provider once more and
     * costs money. borderline: only messages the rules find suspicious but not enough to flag; all: every message.
     */
    aiMode: (mode === 'borderline' || mode === 'all' ? mode : 'off') as ChatFlagAiMode,
    aiModel: process.env.CHAT_FLAG_AI_MODEL?.trim() || 'claude-haiku-5-5',
    aiTimeoutMs: intFromEnv('CHAT_FLAG_AI_TIMEOUT_MS', 20_000, 2000, 120_000),
    /** Days the access log is kept. 0: forever. */
    auditRetentionDays: intFromEnv('CHAT_FLAG_AUDIT_RETENTION_DAYS', 0, 0, 36_500),
  };
};
