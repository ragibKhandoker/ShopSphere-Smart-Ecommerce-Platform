import mongoose from 'mongoose';
import { MODERATION_STATUSES } from './Product.js';
import { MODERATION_CATEGORIES } from './ModerationRule.ts';

// Every important listing moderation event (docs/LISTING_MODERATION.md): automatic decisions, admin decisions, a
// seller's resubmission, provider failures and rule changes. Never the listing's text: ids, statuses and reasons.

export const MODERATION_AUDIT_ACTIONS = [
  'auto_decision',
  'approve',
  'reject',
  'request_changes',
  'escalate',
  'resubmit',
  'provider_failed',
  'rule_created',
  'rule_updated',
  'rule_deleted',
  'rule_archived',
  // Copied-photo detection (docs/COPIED_PHOTOS.md): an admin's decision about a photo match.
  'photo_authorized',
  'photo_false_positive',
  'photo_flagged',
  'photo_confirmed',
  'photo_whitelisted',
  // The moderation job queue (docs/AI_MODERATION_QUEUE.md).
  'job_retried',
  'job_cancelled',
  'job_failed',
  'reanalyzed',
  'suspend',
  'evidence_requested',
  'false_positive',
  'note',
] as const;

const moderationAuditLogSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null },
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    actor: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    actorRole: { type: String, enum: ['system', 'admin', 'seller'], required: true },
    action: { type: String, enum: MODERATION_AUDIT_ACTIONS, required: true },
    previousStatus: { type: String, enum: [...MODERATION_STATUSES, null], default: null },
    newStatus: { type: String, enum: [...MODERATION_STATUSES, null], default: null },
    // Admin notes and rejection reasons. For an escalation, internal: not shown to the seller.
    reason: { type: String, default: '', maxlength: 2000 },
    // What sellers may read of it (empty for internal entries).
    sellerReason: { type: String, default: '', maxlength: 2000 },
    ruleIds: { type: [String], default: [] },
    // Automatic decisions: what was found and how long the check took (analytics).
    categories: { type: [String], enum: MODERATION_CATEGORIES, default: [] },
    processingMs: { type: Number, default: null },
    // The rule a rule_* entry is about.
    rule: { type: mongoose.Schema.Types.ObjectId, ref: 'ModerationRule', default: null },
    // The photo match a photo_* entry is about.
    photoMatch: { type: mongoose.Schema.Types.ObjectId, ref: 'CopiedImageMatch', default: null },
    at: { type: Date, default: Date.now },
  },
  { versionKey: false },
);

moderationAuditLogSchema.index({ product: 1, at: -1 });
moderationAuditLogSchema.index({ at: -1 });
moderationAuditLogSchema.index({ action: 1, at: -1 });
moderationAuditLogSchema.index({ actorRole: 1, at: -1 });

export default mongoose.model('ModerationAuditLog', moderationAuditLogSchema);
