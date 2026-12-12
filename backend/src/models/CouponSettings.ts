import mongoose from 'mongoose';
import { WELCOME_COUPON_DEFAULTS as DEFAULTS } from '../config/couponConfig.ts';

/** The welcome coupon rules saved by an admin: one document, or none while the defaults are in use. */
export const WELCOME_SETTINGS_ID = 'welcome';

const couponSettingsSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    enabled: { type: Boolean, default: DEFAULTS.enabled },
    discountPercent: { type: Number, default: DEFAULTS.discountPercent },
    maxDiscount: { type: Number, default: DEFAULTS.maxDiscount },
    minPurchase: { type: Number, default: DEFAULTS.minPurchase },
    validityDays: { type: Number, default: DEFAULTS.validityDays },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

export default mongoose.model('CouponSettings', couponSettingsSchema);
