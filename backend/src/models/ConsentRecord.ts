import mongoose from 'mongoose';

// One browser's cookie consent (docs/COOKIE_CONSENT.md): proof of what a visitor chose, and when, under which
// version of the cookie policy. Anonymous on purpose: the id is random and made by the browser; no account, IP
// address, user agent or other device data is kept. MongoDB deletes a record by itself at `deleteAt`.

export const CONSENT_STATUSES = ['accepted_all', 'rejected_optional', 'customized'] as const;
/** Decisions kept per record, newest last. */
export const MAX_HISTORY = 20;
/** Kept for a year after the last decision, then deleted. */
export const RETENTION_MS = 365 * 86_400_000;

const choices = {
  functional: { type: Boolean, required: true },
  analytics: { type: Boolean, required: true },
  marketing: { type: Boolean, required: true },
};

const decisionSchema = new mongoose.Schema(
  { ...choices, status: { type: String, enum: CONSENT_STATUSES, required: true }, version: { type: String, required: true }, at: { type: Date, required: true } },
  { _id: false },
);

const consentRecordSchema = new mongoose.Schema(
  {
    consentId: { type: String, required: true, unique: true, immutable: true },
    ...choices,
    status: { type: String, enum: CONSENT_STATUSES, required: true },
    version: { type: String, required: true },
    consentedAt: { type: Date, required: true },
    /** Earlier decisions and this one. */
    history: { type: [decisionSchema], default: [] },
    deleteAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

consentRecordSchema.index({ deleteAt: 1 }, { expireAfterSeconds: 0 });
consentRecordSchema.index({ consentedAt: -1 });
consentRecordSchema.index({ status: 1, consentedAt: -1 });
consentRecordSchema.index({ version: 1 });

export default mongoose.model('ConsentRecord', consentRecordSchema);
