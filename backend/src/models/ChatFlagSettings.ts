import mongoose from 'mongoose';

// How the system flags conversations (docs/FLAGGED_CHATS.md): one document, changed by super admins. Without it the
// defaults below apply.

export const CHAT_FLAG_SETTINGS_ID = 'chat-flags';

const chatFlagSettingsSchema = new mongoose.Schema(
  {
    _id: { type: String, default: CHAT_FLAG_SETTINGS_ID },
    enabled: { type: Boolean, default: true },
    flagScore: { type: Number, default: 55 },
    mediumScore: { type: Number, default: 65 },
    highScore: { type: Number, default: 80 },
    criticalScore: { type: Number, default: 92 },
    repeatedAbuse: { type: Number, default: 3 },
    dueHours: {
      low: { type: Number, default: 168 },
      medium: { type: Number, default: 72 },
      high: { type: Number, default: 24 },
      critical: { type: Number, default: 4 },
    },
    retentionDays: { type: Number, default: 180 },
    disabledRules: { type: [String], default: [] },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

export default mongoose.model('ChatFlagSettings', chatFlagSettingsSchema);
