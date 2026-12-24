import type { ChatFlagSettings as Settings, ChatFlagSeverity } from '@shopsphere/shared';
import ChatFlagSettings, { CHAT_FLAG_SETTINGS_ID } from '../../models/ChatFlagSettings.ts';

// The rules and thresholds a super admin sets on the page (docs/FLAGGED_CHATS.md). Read for every message of the
// assistant, so they are kept in memory for a short while.

const KEEP_MS = 30_000;

export const DEFAULT_CHAT_FLAG_SETTINGS: Settings = {
  enabled: true,
  flagScore: 55,
  mediumScore: 65,
  highScore: 80,
  criticalScore: 92,
  repeatedAbuse: 3,
  dueHours: { low: 168, medium: 72, high: 24, critical: 4 },
  retentionDays: 180,
  disabledRules: [],
};

let kept: { settings: Settings; until: number } | null = null;

export const chatFlagSettings = async ({ fresh = false } = {}): Promise<Settings> => {
  if (!fresh && kept && kept.until > Date.now()) return kept.settings;
  const d = DEFAULT_CHAT_FLAG_SETTINGS;
  const s = await ChatFlagSettings.findById(CHAT_FLAG_SETTINGS_ID).lean<Partial<Settings>>();
  const settings: Settings = {
    enabled: s?.enabled ?? d.enabled,
    flagScore: s?.flagScore ?? d.flagScore,
    mediumScore: s?.mediumScore ?? d.mediumScore,
    highScore: s?.highScore ?? d.highScore,
    criticalScore: s?.criticalScore ?? d.criticalScore,
    repeatedAbuse: s?.repeatedAbuse ?? d.repeatedAbuse,
    dueHours: { ...d.dueHours, ...s?.dueHours },
    retentionDays: s?.retentionDays ?? d.retentionDays,
    disabledRules: s?.disabledRules ?? d.disabledRules,
  };
  kept = { settings, until: Date.now() + KEEP_MS };
  return settings;
};

export const saveChatFlagSettings = async (settings: Settings, by: string) => {
  await ChatFlagSettings.updateOne({ _id: CHAT_FLAG_SETTINGS_ID }, { $set: { ...settings, updatedBy: by } }, { upsert: true });
  kept = null;
  return chatFlagSettings();
};

export const severityOf = (score: number, s: Settings): ChatFlagSeverity =>
  score >= s.criticalScore ? 'critical' : score >= s.highScore ? 'high' : score >= s.mediumScore ? 'medium' : 'low';

/** For tests. */
export const forgetChatFlagSettings = () => {
  kept = null;
};
