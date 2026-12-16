import mongoose from 'mongoose';

// The audit log and security events (services/auditLog.ts, docs/AUDIT_LOG.md).
//
// Written once by the server, never changed through the app: saving an existing record, and every update,
// replace or delete query through this model, throws. No route changes or deletes a record. Two exceptions,
// both in services/auditLog.ts, server-side and never reachable from a request:
//   - deleting an account blanks the name and email on that person's records (redactAuditUser);
//   - AUDIT_LOG_RETENTION_DAYS, when set, prunes records older than that (pruneAuditLogs).
// Without that setting nothing is ever deleted.
//
// Holds no passwords, codes, tokens or payment details: metadata is cleaned before it is saved.

export const AUDIT_CATEGORIES = ['authentication', 'user', 'business', 'security'] as const;
export const AUDIT_STATUSES = ['SUCCESS', 'FAILED', 'WARNING'] as const;
export const AUDIT_SEVERITIES = ['info', 'low', 'medium', 'high'] as const;

const auditLogSchema = new mongoose.Schema(
  {
    // Who it was about. null when nobody was signed in (a failed sign-in for an unknown email, a refused token).
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, immutable: true },
    // Copied at the time, so the record still reads right after the person changes their name.
    userName: { type: String, maxlength: 120, default: '', immutable: true },
    userEmail: { type: String, maxlength: 254, default: '', immutable: true },
    action: { type: String, required: true, maxlength: 60, immutable: true },
    category: { type: String, enum: AUDIT_CATEGORIES, required: true, immutable: true },
    description: { type: String, maxlength: 300, default: '', immutable: true },
    resourceType: { type: String, maxlength: 40, default: '', immutable: true },
    resourceId: { type: String, maxlength: 64, default: '', immutable: true },
    ipAddress: { type: String, maxlength: 64, default: '', immutable: true },
    userAgent: { type: String, maxlength: 300, default: '', immutable: true },
    status: { type: String, enum: AUDIT_STATUSES, required: true, immutable: true },
    severity: { type: String, enum: AUDIT_SEVERITIES, default: 'info', immutable: true },
    metadata: { type: mongoose.Schema.Types.Mixed, default: () => ({}), immutable: true },
  },
  { timestamps: { createdAt: true, updatedAt: false }, minimize: false },
);

auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ userId: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });
auditLogSchema.index({ category: 1, createdAt: -1 });
auditLogSchema.index({ status: 1, createdAt: -1 });
auditLogSchema.index({ ipAddress: 1, createdAt: -1 });

class ImmutableAuditLog extends Error {
  constructor() {
    super('Audit log records cannot be changed or deleted');
    this.name = 'ImmutableAuditLog';
  }
}

auditLogSchema.pre('save', function () {
  if (!this.isNew) throw new ImmutableAuditLog();
});

// Every update, replace and delete query through the model.
const CHANGES = /^(updateOne|updateMany|findOneAndUpdate|replaceOne|findOneAndReplace|deleteOne|deleteMany|findOneAndDelete)$/;

auditLogSchema.pre(CHANGES, function () {
  throw new ImmutableAuditLog();
});
auditLogSchema.pre(['deleteOne'], { document: true, query: false }, function () {
  throw new ImmutableAuditLog();
});
auditLogSchema.pre('bulkWrite', function () {
  throw new ImmutableAuditLog();
});

export default mongoose.model('AuditLog', auditLogSchema);
