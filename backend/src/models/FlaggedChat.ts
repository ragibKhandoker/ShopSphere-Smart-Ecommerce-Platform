import type { ChatFlagCategory, ChatFlagSeverity, ChatFlagSource, ChatFlagStatus, ChatFlagTeam } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { encryptedFieldsPlugin } from './plugins/encryptedFields.ts';

// A shopping assistant conversation the system flagged (docs/FLAGGED_CHATS.md). One open flag per conversation and
// category: what is found later is added to it. Once it is closed, a new event opens a new flag.
//
// The conversation itself is never touched. The flagged messages are copied here, encrypted, because the customer may
// delete the conversation and MongoDB does so after ASSISTANT_RETENTION_DAYS. They go with the flag (retention).

export const CHAT_FLAG_CATEGORIES: ChatFlagCategory[] = ['prompt_injection', 'security_violation', 'privacy_violation', 'abusive_content', 'suspicious_activity', 'restricted_content', 'policy_violation', 'other'];
/** From mild to serious: the position is what the list sorts by. */
export const CHAT_FLAG_SEVERITIES: ChatFlagSeverity[] = ['low', 'medium', 'high', 'critical'];
/** In the order they need attention. */
export const CHAT_FLAG_STATUSES: ChatFlagStatus[] = ['escalated', 'new', 'under_review', 'resolved', 'dismissed'];
export const CHAT_FLAG_SOURCES: ChatFlagSource[] = ['rules', 'behaviour', 'assistant', 'ai'];
export const CHAT_FLAG_TEAMS: ChatFlagTeam[] = ['security', 'compliance'];
export const MAX_DETECTIONS = 100;
export const MAX_EVIDENCE = 40;

const ref = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };

const detectionSchema = new mongoose.Schema(
  {
    /** "<message id>:<rule id>": the same event is never counted twice. */
    key: { type: String, required: true },
    message: { type: mongoose.Schema.Types.ObjectId, required: true },
    ruleId: { type: String, required: true },
    source: { type: String, enum: CHAT_FLAG_SOURCES, required: true },
    reason: { type: String, required: true, maxlength: 200 },
    /** The AI check's own words. Only for those who may read the conversation. */
    detail: { type: String, default: '', maxlength: 400 },
    severity: { type: String, enum: CHAT_FLAG_SEVERITIES, required: true },
    score: { type: Number, required: true },
    at: { type: Date, required: true },
  },
  { _id: false },
);

const evidenceSchema = new mongoose.Schema(
  {
    message: { type: mongoose.Schema.Types.ObjectId, required: true },
    role: { type: String, enum: ['user', 'assistant'], required: true },
    // Encrypted at rest (config/dataEncryption.ts).
    text: { type: String, required: true },
    at: { type: Date, required: true },
  },
  { _id: false },
);

const escalationSchema = new mongoose.Schema({ team: { type: String, enum: CHAT_FLAG_TEAMS, required: true }, reason: { type: String, required: true, maxlength: 1000 }, by: ref, at: { type: Date, required: true } }, { _id: false });

const flaggedChatSchema = new mongoose.Schema(
  {
    reference: { type: String, required: true, unique: true, immutable: true },
    conversation: { type: mongoose.Schema.Types.ObjectId, ref: 'AssistantConversation', required: true, immutable: true },
    conversationStartedAt: { type: Date, default: null },
    /** null: a guest, or an account that was deleted. */
    user: ref,
    category: { type: String, enum: CHAT_FLAG_CATEGORIES, required: true, immutable: true },
    severity: { type: String, enum: CHAT_FLAG_SEVERITIES, required: true },
    severityRank: { type: Number, required: true },
    score: { type: Number, required: true },
    /** The strongest finding: which rule, where from, and why. */
    ruleId: { type: String, required: true },
    source: { type: String, enum: CHAT_FLAG_SOURCES, required: true },
    reason: { type: String, required: true, maxlength: 200 },
    /** Which teams may read it: from its category, and added to by escalation. */
    teams: { type: [String], enum: CHAT_FLAG_TEAMS, default: [] },
    detections: { type: [detectionSchema], default: [] },
    messageIds: { type: [mongoose.Schema.Types.ObjectId], default: [] },
    evidence: { type: [evidenceSchema], default: [] },

    status: { type: String, enum: CHAT_FLAG_STATUSES, default: 'new' },
    statusRank: { type: Number, default: 1 },
    open: { type: Boolean, default: true },
    assignedTo: ref,
    /** A support admin a super admin gave this flag to: only then may they read the conversation. */
    contentFor: ref,
    reviewStartedAt: { type: Date, default: null },
    reviewStartedBy: ref,
    escalations: { type: [escalationSchema], default: [] },
    closedAt: { type: Date, default: null },
    closedBy: ref,
    /** The resolution summary, or why it was dismissed. */
    closingNote: { type: String, default: '', maxlength: 2000 },
    dueAt: { type: Date, default: null },
    /** The overdue notice went out. */
    overdueNotifiedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// One open flag per conversation and category, also when two messages are checked at the same moment.
flaggedChatSchema.index({ conversation: 1, category: 1 }, { unique: true, name: 'one_open_flag', partialFilterExpression: { open: true } });
flaggedChatSchema.index({ conversation: 1, createdAt: -1 });
flaggedChatSchema.index({ 'detections.key': 1 });
flaggedChatSchema.index({ user: 1, createdAt: -1 });
flaggedChatSchema.index({ createdAt: -1 });
flaggedChatSchema.index({ severityRank: -1, createdAt: -1 });
flaggedChatSchema.index({ statusRank: 1, createdAt: -1 });
flaggedChatSchema.index({ status: 1, createdAt: -1 });
flaggedChatSchema.index({ category: 1, createdAt: -1 });
flaggedChatSchema.index({ teams: 1, createdAt: -1 });
flaggedChatSchema.index({ assignedTo: 1, createdAt: -1 });
flaggedChatSchema.index({ open: 1, dueAt: 1 });
flaggedChatSchema.index({ closedAt: 1 });

flaggedChatSchema.plugin(encryptedFieldsPlugin, { collection: 'flaggedchats' });

export default mongoose.model('FlaggedChat', flaggedChatSchema);
