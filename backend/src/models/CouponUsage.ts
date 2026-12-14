import mongoose from 'mongoose';

// Which customer used which promo code for which order. Written when the order is placed, and taken away
// again when all of it is cancelled (services/promoCodes.ts). Welcome coupons keep this in the coupon itself.
const couponUsageSchema = new mongoose.Schema(
  {
    coupon: { type: mongoose.Schema.Types.ObjectId, ref: 'Coupon', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
    // The customer's 1st use has 0, the 2nd 1, … Of two orders at the same moment only one can take a number,
    // which is what keeps a customer within their limit.
    slot: { type: Number, required: true, min: 0 },
    // What the customer saved, in taka.
    discount: { type: Number, required: true, min: 0 },
    usedAt: { type: Date, required: true },
  },
  { versionKey: false },
);

couponUsageSchema.index({ coupon: 1, user: 1, slot: 1 }, { unique: true });
couponUsageSchema.index({ order: 1 }, { unique: true });
couponUsageSchema.index({ coupon: 1, usedAt: -1 });

export default mongoose.model('CouponUsage', couponUsageSchema);
