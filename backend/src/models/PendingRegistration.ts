import mongoose from 'mongoose';
import { BUSINESS_TYPES } from './User.js';
import { encryptedFieldsPlugin } from './plugins/encryptedFields.ts';

// A sign-up waiting for its email code. The real User is created only when the code is
// verified, so an unverified email never becomes a customer or seller account (and can't
// sign in, place orders or appear in the admin lists).
//
// One document per email. Holds the bcrypt hash of the chosen password, never the password
// itself, and an HMAC of the current code, never the code. Deleted automatically (TTL index)
// 30 minutes after the last code was sent, and right away once the code is used.
const pendingSellerSchema = new mongoose.Schema(
  {
    shopName: { type: String, required: true, trim: true, maxlength: 50 },
    slug: { type: String, required: true, lowercase: true, trim: true },
    businessType: { type: String, enum: BUSINESS_TYPES, default: 'individual' },
  },
  { _id: false },
);

const pendingRegistrationSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    passwordHash: { type: String, select: false },
    // Stored encrypted (docs/DATA_ENCRYPTION_MIGRATION.md).
    phone: { type: String, trim: true, default: '' },
    role: { type: String, enum: ['customer', 'seller'], required: true },
    seller: { type: pendingSellerSchema, default: undefined },
    // The customer whose referral link was used, once the server has checked it (services/referrals.ts).
    referredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    // The policies agreed to on the form, and when: recorded once the account exists (docs/LEGAL_PAGES.md).
    acceptedPolicies: { type: [new mongoose.Schema({ slug: { type: String, required: true }, version: { type: Number, required: true } }, { _id: false })], default: undefined },
    policiesAcceptedAt: { type: Date },
    // The email already has an account. Kept so the reply to the sign-up form looks exactly
    // the same either way (no way to test which emails are registered); this row can never be
    // verified, and its "code" email tells the owner to sign in instead.
    existingAccount: { type: Boolean, default: false },

    // SHA-256 of the random ticket returned to the browser that submitted the form.
    ticketHash: { type: String, required: true, select: false },
    // HMAC of the current code; unset once it is used up (too many wrong tries).
    otpHash: { type: String, select: false },
    otpExpiresAt: { type: Date, required: true },
    // Wrong guesses against the current code; reset when a new code is sent.
    attempts: { type: Number, default: 0, min: 0 },

    lastSentAt: { type: Date, required: true },
    // Codes sent in the current hour-long window (abuse limit per email).
    sendCount: { type: Number, default: 1, min: 0 },
    sendWindowStart: { type: Date, required: true },

    // When MongoDB deletes the row (TTL index below).
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true },
);

pendingRegistrationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

pendingRegistrationSchema.plugin(encryptedFieldsPlugin, { collection: 'pendingregistrations' });

export default mongoose.model('PendingRegistration', pendingRegistrationSchema);
