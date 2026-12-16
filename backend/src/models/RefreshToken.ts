import mongoose from 'mongoose';

// One refresh token. Every sign-in starts a "family" (= one session on one device); each
// refresh retires the token it was given (rotatedAt + replacedBy) and adds the next one to the
// same family. Only a SHA-256 hash of the token is stored, never the token itself.
//
//   active   rotatedAt = null, revokedAt = null, expiresAt in the future
//   rotated  already exchanged for a newer token: using it again means it was copied, and the
//            whole family is revoked (reuse detection)
//   revoked  revokedAt set: the session was signed out (all tokens of the family at once)
//
// Documents delete themselves when they expire (TTL index on expiresAt); rotated ones are kept
// until then so a stolen, already-used token is still recognised.

export const REVOKE_REASONS = [
  'logout',
  'logout_all',
  'session_revoked',
  'replaced',
  'password_changed',
  'password_reset',
  'reuse_detected',
  'account_disabled',
  'device_revoked',
  'account_closed',
] as const;
export type RevokeReason = (typeof REVOKE_REASONS)[number];

const refreshTokenSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    tokenHash: { type: String, required: true },
    // Random id shared by every token of one sign-in; also the session id in access tokens.
    family: { type: String, required: true },
    // The browser it started on (models/UserDevice.ts); null for sessions from before that existed.
    device: { type: mongoose.Schema.Types.ObjectId, ref: 'UserDevice', default: null },
    // "Keep me signed in": the cookie outlives the browser. Otherwise it's a browser-session cookie.
    persistent: { type: Boolean, default: true },
    // When the sign-in happened (copied to each new token; caps the session's total length).
    sessionStartedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    rotatedAt: { type: Date, default: null },
    replacedBy: { type: mongoose.Schema.Types.ObjectId, default: null },
    lastUsedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    revokedReason: { type: String, enum: REVOKE_REASONS },
    // Shown in "Where you're signed in".
    userAgent: { type: String, default: '', maxlength: 300 },
    ip: { type: String, default: '', maxlength: 64 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

refreshTokenSchema.index({ tokenHash: 1 }, { unique: true });
refreshTokenSchema.index({ family: 1, revokedAt: 1 });
// A user's current sessions (one active token per family).
refreshTokenSchema.index({ user: 1, revokedAt: 1, rotatedAt: 1 });
refreshTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

const RefreshToken = mongoose.model('RefreshToken', refreshTokenSchema);
export default RefreshToken;
