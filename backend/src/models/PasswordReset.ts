import mongoose from 'mongoose';

// A password reset request ("forgot password"), one per email address.
//
//   1. code sent     otpHash set, otpExpiresAt in 10 minutes, attempts counted
//   2. code correct  otpHash removed (single use), verifiedAt set, resetTokenHash issued
//   3. password set  usedAt set: the reset token can never be used again
//
// Neither the code nor the reset token is stored: the code as an HMAC bound to this row, the
// token as a SHA-256 hash. A request for an email without an account is a decoy row (user = null,
// a hash no code can match), so the API behaves the same either way and reveals nothing.
// Rows delete themselves via the TTL index on expiresAt.

const passwordResetSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, lowercase: true, trim: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },

    otpHash: { type: String, select: false },
    otpExpiresAt: { type: Date, required: true },
    attempts: { type: Number, default: 0, min: 0 },

    // Per-email limits on codes sent (cooldown, per hour).
    lastSentAt: { type: Date, required: true },
    sendCount: { type: Number, default: 1, min: 0 },
    sendWindowStart: { type: Date, required: true },

    verifiedAt: { type: Date, default: null },
    resetTokenHash: { type: String, select: false },
    resetTokenExpiresAt: { type: Date, default: null },
    usedAt: { type: Date, default: null },

    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

passwordResetSchema.index({ email: 1 }, { unique: true });
passwordResetSchema.index({ user: 1 });
passwordResetSchema.index({ resetTokenHash: 1 }, { unique: true, sparse: true });
passwordResetSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('PasswordReset', passwordResetSchema);
