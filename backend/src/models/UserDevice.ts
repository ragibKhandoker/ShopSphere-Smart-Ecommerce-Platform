import mongoose from 'mongoose';

// A browser that has signed in to an account (services/deviceService.ts, docs/DEVICES.md). It is recognised
// by a random token in an httpOnly cookie; only the token's SHA-256 hash is stored.
//
//   trusted  revokedAt = null: signing in from it again is nothing new
//   revoked  revokedAt set: its token is refused, so the next sign-in counts as a new device
//
// Rows delete themselves when the device hasn't been used for a long time (TTL index on expiresAt).

const userDeviceSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  tokenHash: { type: String, required: true },
  // The latest of each. The browser, system and type are read from the user agent when they are shown.
  userAgent: { type: String, default: '', maxlength: 300 },
  ip: { type: String, default: '', maxlength: 64 },
  /** "Dhaka, Bangladesh", or '' when unknown (services/ipLocation.ts). */
  location: { type: String, default: '', maxlength: 130 },
  firstSeenAt: { type: Date, required: true },
  lastSeenAt: { type: Date, required: true },
  revokedAt: { type: Date, default: null },
  expiresAt: { type: Date, required: true },
});

userDeviceSchema.index({ user: 1, tokenHash: 1 }, { unique: true });
userDeviceSchema.index({ user: 1, lastSeenAt: -1 });
userDeviceSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('UserDevice', userDeviceSchema);
