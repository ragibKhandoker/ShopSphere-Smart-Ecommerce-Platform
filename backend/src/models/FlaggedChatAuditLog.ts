import type { ChatFlagAuditAction } from '@shopsphere/shared';
import mongoose from 'mongoose';
import { appendOnly } from './plugins/appendOnly.ts';

// Every access to flagged chats, allowed or refused (docs/FLAGGED_CHATS.md). Append-only: no route, and no query
// through this model, changes or deletes a record. Each record is signed together with the one before it
// (services/chatFlags/accessLog.ts), so a record changed or removed in the database itself is noticed.
//
// Holds who, what, when and why: never anything from a conversation.

export const CHAT_FLAG_AUDIT_ACTIONS: ChatFlagAuditAction[] = [
  'flag_opened',
  'conversation_viewed',
  'message_viewed',
  'content_searched',
  'flags_searched',
  'conversation_exported',
  'review_started',
  'reopened',
  'assigned',
  'note_added',
  'escalated',
  'resolved',
  'dismissed',
  'settings_changed',
  'access_changed',
  'audit_viewed',
  'access_attempt',
];
export const CHAT_FLAG_AUDIT_RESULTS = ['granted', 'denied', 'failed'] as const;

const flaggedChatAuditLogSchema = new mongoose.Schema(
  {
    seq: { type: Number, required: true, unique: true },
    admin: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    // As they were at the time.
    adminName: { type: String, default: '' },
    adminRole: { type: String, default: '' },
    flag: { type: mongoose.Schema.Types.ObjectId, ref: 'FlaggedChat', default: null },
    flagReference: { type: String, default: '' },
    conversation: { type: mongoose.Schema.Types.ObjectId, default: null },
    action: { type: String, enum: CHAT_FLAG_AUDIT_ACTIONS, required: true },
    result: { type: String, enum: CHAT_FLAG_AUDIT_RESULTS, required: true },
    reason: { type: String, default: '' },
    relatedAction: { type: String, default: '' },
    // Kept as JSON text, so that what was signed is exactly what is read back.
    previousState: { type: String, default: '{}' },
    newState: { type: String, default: '{}' },
    ipAddress: { type: String, default: '' },
    userAgent: { type: String, default: '' },
    createdAt: { type: Date, required: true },
    previousSignature: { type: String, default: '' },
    keyId: { type: String, required: true },
    signature: { type: String, required: true },
  },
  { versionKey: false },
);

flaggedChatAuditLogSchema.index({ createdAt: -1 });
flaggedChatAuditLogSchema.index({ flag: 1, seq: -1 });
flaggedChatAuditLogSchema.index({ admin: 1, seq: -1 });
flaggedChatAuditLogSchema.index({ action: 1, seq: -1 });
flaggedChatAuditLogSchema.index({ result: 1, seq: -1 });
flaggedChatAuditLogSchema.plugin(appendOnly, { name: 'Flagged chat audit' });

export default mongoose.model('FlaggedChatAuditLog', flaggedChatAuditLogSchema);
