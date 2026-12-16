import mongoose from 'mongoose';

// What admins did to accounts (services/adminUsers.ts, docs/USER_MANAGEMENT.md). Written once, never changed:
// who did it, to whom, what, why and when. Kept as long as the database: nothing deletes it.

export const AUDIT_ACTIONS = ['block', 'unblock'] as const;

const adminAuditLogSchema = new mongoose.Schema(
  {
    admin: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    target: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    action: { type: String, enum: AUDIT_ACTIONS, required: true, immutable: true },
    reason: { type: String, maxlength: 300, default: '', immutable: true },
    // How many signed-in sessions blocking ended.
    sessionsEnded: { type: Number, min: 0, immutable: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

adminAuditLogSchema.index({ target: 1, createdAt: -1 });
adminAuditLogSchema.index({ admin: 1, createdAt: -1 });

export default mongoose.model('AdminAuditLog', adminAuditLogSchema);
