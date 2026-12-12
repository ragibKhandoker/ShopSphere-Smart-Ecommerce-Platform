import mongoose from 'mongoose';

// An email waiting to be sent, or already sent (services/emailService.ts). Kept in the database so a
// restart or a slow mail server never loses one.
//
//   pending -> sending -> sent
//                      -> pending again (tried later) -> … -> failed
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
    // What the template needs. Removed once the email is sent or given up. Never a code or a token.
    data: { type: mongoose.Schema.Types.Mixed },
    status: { type: String, enum: EMAIL_JOB_STATUSES, default: 'pending' },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: Date.now },
    // While sending: after this, the sender is taken to have crashed and the job is free again.
    lockedUntil: { type: Date },
    sentAt: { type: Date },
    lastError: { type: String },
  },
  { timestamps: true },
);

emailJobSchema.index({ status: 1, nextAttemptAt: 1 });
emailJobSchema.index({ createdAt: 1 }, { expireAfterSeconds: KEEP_DAYS * 24 * 60 * 60 });

export default mongoose.model('EmailJob', emailJobSchema);
