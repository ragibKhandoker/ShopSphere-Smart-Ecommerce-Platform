import mongoose from 'mongoose';

// An email waiting to be sent, or already sent (services/emailService.ts). Kept in the database so a
// restart or a slow mail server never loses one. It is also the email log that admins see
// (services/emailLogs.ts, /admin/emails).
//
//   pending -> sending -> sent
//                      -> pending again (tried later) -> … -> failed -> (an admin sends it again) pending
//
// `key` names what the email is about, e.g. "order:<id>:shipped". It is unique: the same thing is
// never emailed twice, however often it is asked for.

export const EMAIL_JOB_STATUSES = ['pending', 'sending', 'sent', 'failed'] as const;

const KEEP_DAYS = 90;

const emailJobSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    to: { type: String, required: true },
    template: { type: String, required: true },
    // What it is about, for the log (EmailType in shared/src/email.ts): order_shipped, refund, welcome…
    type: { type: String },
    // What the template needs. Removed once the email is sent. A failed one keeps it, so an admin can send
    // it again, until the job itself is deleted. Never a code or a token.
    data: { type: mongoose.Schema.Types.Mixed },
    // Who it is for and what it is about, for the log. The recipient's address always comes from their
    // account, never from a request.
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
    orderNumber: { type: String },
    subject: { type: String, maxlength: 300 },
    // One of many at once (back in stock): waits until the emails people expect right away are sent.
    bulk: { type: Boolean },
    status: { type: String, enum: EMAIL_JOB_STATUSES, default: 'pending' },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: Date.now },
    lastAttemptAt: { type: Date },
    // While sending: after this, the sender is taken to have crashed and the job is free again.
    lockedUntil: { type: Date },
    sentAt: { type: Date },
    lastError: { type: String },
    // An admin sent a failed one again: how often, and the last time (its age counts from then).
    retries: { type: Number, default: 0 },
    retriedAt: { type: Date },
  },
  { timestamps: true },
);

emailJobSchema.index({ status: 1, nextAttemptAt: 1 });
emailJobSchema.index({ status: 1, bulk: 1, nextAttemptAt: 1 });
emailJobSchema.index({ createdAt: 1 }, { expireAfterSeconds: KEEP_DAYS * 24 * 60 * 60 });
// The admin's email log: by status and type, newest first; one order's or one account's emails.
emailJobSchema.index({ status: 1, type: 1, createdAt: -1 });
emailJobSchema.index({ type: 1, createdAt: -1 });
emailJobSchema.index({ order: 1 }, { sparse: true });
emailJobSchema.index({ user: 1 }, { sparse: true });
emailJobSchema.index({ orderNumber: 1 }, { sparse: true });

export default mongoose.model('EmailJob', emailJobSchema);
