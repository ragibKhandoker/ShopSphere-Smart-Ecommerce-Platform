import mongoose from 'mongoose';

// A code sent to confirm the email address of an existing account (after it was changed, or on
// accounts older than email verification). Sign-ups use PendingRegistration instead.
// One per user, and only for the address it was sent to. The code is stored as an HMAC, never as it is.
// Rows delete themselves via the TTL index on expiresAt.

const emailVerificationSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    email: { type: String, required: true, lowercase: true, trim: true },

    // Removed once the code was used or locked.
    otpHash: { type: String, select: false },
    otpExpiresAt: { type: Date, required: true },
    attempts: { type: Number, default: 0, min: 0 },

    // Per-account limits on codes sent (cooldown, per hour).
    lastSentAt: { type: Date, required: true },
    sendCount: { type: Number, default: 1, min: 0 },
    sendWindowStart: { type: Date, required: true },

    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

emailVerificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('EmailVerification', emailVerificationSchema);
