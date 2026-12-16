import mongoose from 'mongoose';

// Two-step sign-in by email code (services/twoFactor.ts): the code a user has to enter to sign in, or to
// turn two-step sign-in on. One row per user and purpose, so a new code always replaces the old one.
//
//   1. code sent     tokenHash (who may answer), otpHash, otpExpiresAt in 5 minutes, attempts counted
//   2. code correct  otpHash removed (single use), consumedAt set: the session starts after this
//
// Neither the code nor the challenge token is stored: the code as an HMAC bound to this row, the token
// as a SHA-256 hash. A used row keeps only its counters, for the daily limit, and then deletes itself
// via the TTL index on expiresAt.

export const CHALLENGE_PURPOSES = ['login', 'enable', 'close'] as const;

const twoFactorChallengeSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    purpose: { type: String, enum: CHALLENGE_PURPOSES, required: true },
    /** Where the code went. It can't confirm anything after the account's address has changed. */
    email: { type: String, required: true, lowercase: true, trim: true },

    tokenHash: { type: String, required: true, select: false },
    /** After this the password has to be entered again; asking for another code doesn't move it. */
    tokenExpiresAt: { type: Date, required: true },
    /** "Keep me signed in" as chosen on the sign-in form. */
    persistent: { type: Boolean, default: true },

    otpHash: { type: String, select: false },
    otpExpiresAt: { type: Date, required: true },
    attempts: { type: Number, default: 0, min: 0 },
    consumedAt: { type: Date, default: null },

    // Per-account limits on codes sent (cooldown, per hour, per day).
    lastSentAt: { type: Date, required: true },
    sendCount: { type: Number, default: 1, min: 0 },
    sendWindowStart: { type: Date, required: true },
    daySendCount: { type: Number, default: 1, min: 0 },
    dayWindowStart: { type: Date, required: true },

    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

twoFactorChallengeSchema.index({ user: 1, purpose: 1 }, { unique: true });
twoFactorChallengeSchema.index({ tokenHash: 1 }, { unique: true });
twoFactorChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('TwoFactorChallenge', twoFactorChallengeSchema);
