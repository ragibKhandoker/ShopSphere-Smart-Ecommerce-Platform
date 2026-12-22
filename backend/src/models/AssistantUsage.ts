import mongoose from 'mongoose';

// Usage records of the shopping assistant, for Admin > AI assistant (docs/AI_TOOL_BASED_ANSWERS.md). No message
// text, no tool arguments, no account: what ran, how it went and how long it took. Kept
// ASSISTANT_ANALYTICS_RETENTION_DAYS (TTL on expiresAt).
//
//   kind 'turn': one answer: its outcome, how many tool calls and rounds, tokens, and whether a fallback answered.
//   kind 'tool': one tool call: its name, outcome and duration.

export const USAGE_OUTCOMES = ['answered', 'failed', 'refused', 'success', 'error', 'denied'] as const;

const assistantUsageSchema = new mongoose.Schema({
  kind: { type: String, enum: ['turn', 'tool'], required: true },
  at: { type: Date, default: Date.now },
  outcome: { type: String, enum: USAGE_OUTCOMES, required: true },
  tool: { type: String },
  errorCode: { type: String },
  durationMs: { type: Number, default: 0 },
  // Turns only.
  toolCalls: { type: Number },
  rounds: { type: Number },
  inputTokens: { type: Number },
  outputTokens: { type: Number },
  fallback: { type: Boolean },
  language: { type: String },
  signedIn: { type: Boolean },
  expiresAt: { type: Date, required: true },
});

assistantUsageSchema.index({ kind: 1, at: -1 });
assistantUsageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('AssistantUsage', assistantUsageSchema);
