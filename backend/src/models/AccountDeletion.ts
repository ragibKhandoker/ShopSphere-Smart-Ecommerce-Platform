import mongoose from 'mongoose';

// A request to close an account, and the record of its deletion (services/accountClosure.ts,
// docs/ACCOUNT_DATA.md).
//
//   pending ──(scheduledAt reached)──▶ processing ──▶ completed
//      │                                   │
//      └──(owner cancels)──▶ cancelled     └──▶ failed ──(next run, or an admin)──▶ processing
//
// Holds no personal data: the account id (which, once deleted, points to an anonymized record), dates,
// the steps done and what happened when. It is the audit trail of the deletion, so nothing removes it.
// `open` is set while pending or processing: the unique index allows one open request per account.

export const DELETION_STATUSES = ['pending', 'processing', 'cancelled', 'completed', 'failed'] as const;
export const DELETION_STEPS = [
  'sessions',
  'security',
  'shopping',
  'reviews',
  'messages',
  'notifications',
  'exports',
  'store',
  'orders',
  'emails',
  'profile',
] as const;
export const DELETION_EVENTS = ['requested', 'reminder_sent', 'cancelled', 'started', 'step_done', 'completed', 'failed', 'retried'] as const;
export const CLOSURE_REASONS = ['not_using', 'privacy', 'other_account', 'bad_experience', 'too_many_emails', 'other'] as const;

const eventSchema = new mongoose.Schema(
  {
    type: { type: String, enum: DELETION_EVENTS, required: true },
    at: { type: Date, required: true },
    actor: { type: String, enum: ['user', 'system', 'admin'], required: true },
    admin: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    step: { type: String, enum: DELETION_STEPS },
    detail: { type: String, maxlength: 120 },
  },
  { _id: false },
);

const accountDeletionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    role: { type: String, required: true, immutable: true },
    status: { type: String, enum: DELETION_STATUSES, required: true, default: 'pending' },
    open: { type: Boolean, default: undefined },
    reason: { type: String, enum: CLOSURE_REASONS, default: null },
    reasonText: { type: String, maxlength: 300, default: '' },
    requestedAt: { type: Date, required: true },
    scheduledAt: { type: Date, required: true },
    reminderSentAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    attempts: { type: Number, default: 0, min: 0 },
    lockedUntil: { type: Date, default: null },
    lastErrorCode: { type: String, default: null, maxlength: 60 },
    // step -> when it finished and how many records it changed. A step that is done is not run again.
    steps: {
      type: [new mongoose.Schema({ step: { type: String, enum: DELETION_STEPS, required: true }, doneAt: Date, count: Number }, { _id: false })],
      default: [],
    },
    events: { type: [eventSchema], default: [] },
    // Products a seller had on sale, taken off sale while the request waits: put back if it is cancelled.
    pausedProducts: { type: [mongoose.Schema.Types.ObjectId], default: undefined },
    // The emailed "closed" message goes to the address the account had. Removed once it is queued.
    notifyEmail: { type: String, select: false },
    notifyName: { type: String, select: false },
    // The token a refused sign-in hands out to cancel the request, as a SHA-256 hash.
    restoreTicketHash: { type: String, select: false },
    restoreTicketExpiresAt: { type: Date, default: null, select: false },
  },
  { timestamps: true },
);

accountDeletionSchema.index({ user: 1 }, { unique: true, partialFilterExpression: { open: true } });
accountDeletionSchema.index({ user: 1, requestedAt: -1 });
accountDeletionSchema.index({ status: 1, scheduledAt: 1 });
accountDeletionSchema.index({ restoreTicketHash: 1 }, { sparse: true });
accountDeletionSchema.index({ requestedAt: -1 });

export default mongoose.model('AccountDeletion', accountDeletionSchema);
