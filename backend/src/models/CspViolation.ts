import mongoose from 'mongoose';

// Content-Security-Policy violations reported by browsers (services/cspReports.ts, docs/SECURITY_HEADERS.md).
// One document per kind of violation, with a count: a page that breaks the policy a million times is still one
// document. At most CSP_REPORT_MAX_DISTINCT documents; each one goes CSP_REPORT_RETENTION_DAYS after it was last
// seen. Nothing personal: no query strings, no code samples, no IP addresses, no user agents.

export const CSP_DISPOSITIONS = ['enforce', 'report'] as const;

const cspViolationSchema = new mongoose.Schema(
  {
    // A hash of what makes two reports the same violation.
    key: { type: String, required: true, unique: true },
    directive: { type: String, required: true, maxlength: 40 },
    blockedUri: { type: String, default: '', maxlength: 220 },
    documentUri: { type: String, default: '', maxlength: 220 },
    sourceFile: { type: String, default: '', maxlength: 220 },
    line: { type: Number, default: null },
    column: { type: Number, default: null },
    disposition: { type: String, enum: CSP_DISPOSITIONS, required: true },
    count: { type: Number, default: 1, min: 1 },
    firstSeenAt: { type: Date, required: true },
    lastSeenAt: { type: Date, required: true },
    // Removed by MongoDB at this time (TTL index); moved on each new report.
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);

cspViolationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
cspViolationSchema.index({ lastSeenAt: -1 });
cspViolationSchema.index({ directive: 1, lastSeenAt: -1 });

export default mongoose.model('CspViolation', cspViolationSchema);
