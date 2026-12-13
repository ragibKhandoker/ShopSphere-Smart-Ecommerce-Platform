import mongoose from 'mongoose';

// Wrong passwords for an email without an account (services/signInLock.ts). The same counters as on User, so
// the sign-in form pauses in exactly the same way and doesn't tell which emails have an account.
// Only a keyed hash of the email is kept, and rows delete themselves via the TTL index on expiresAt.

const unknownSignInSchema = new mongoose.Schema({
  emailHash: { type: String, required: true, unique: true },
  failedLoginAttempts: { type: Number, default: 0, min: 0 },
  lockedUntil: { type: Date, default: null },
  lastFailedLoginAt: { type: Date, default: null },
  expiresAt: { type: Date, required: true },
});

unknownSignInSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('UnknownSignIn', unknownSignInSchema);
