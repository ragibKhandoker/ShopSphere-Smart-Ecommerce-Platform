import mongoose from 'mongoose';

// The phone code of a COD order that needs one (docs/COD_RISK.md, services/codRisk/phoneVerification.ts). One row
// per order: a new code replaces the old one. Neither the code nor the phone number is stored: the code as an HMAC
// bound to this row (utils/otp.ts), the phone as a keyed hash, so a verified phone can be recognised later.
//
//   code sent      otpHash, otpExpiresAt, attempts 0; counted for the cooldown and the hourly limit
//   code correct   otpHash removed (single use), verifiedAt set
//   too many wrong lockedAt set: no more codes for this order; an admin reviews it

const codPhoneVerificationSchema = new mongoose.Schema(
  {
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, immutable: true },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    phoneHash: { type: String, required: true, select: false },
    channel: { type: String, enum: ['sms', 'email'], required: true },

    otpHash: { type: String, select: false },
    otpExpiresAt: { type: Date, default: null },
    attempts: { type: Number, default: 0, min: 0 },
    /** Wrong codes over all codes of this order. */
    totalFailures: { type: Number, default: 0, min: 0 },

    lastSentAt: { type: Date, required: true },
    sendCount: { type: Number, default: 0, min: 0 },
    sendWindowStart: { type: Date, required: true },
    totalSent: { type: Number, default: 0, min: 0 },

    verifiedAt: { type: Date, default: null },
    lockedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

codPhoneVerificationSchema.index({ order: 1 }, { unique: true });
// "Was this phone verified before?" for the customer's next orders.
codPhoneVerificationSchema.index({ customer: 1, phoneHash: 1, verifiedAt: 1 });
codPhoneVerificationSchema.index({ customer: 1, updatedAt: -1 });

export default mongoose.model('CODPhoneVerification', codPhoneVerificationSchema);
