import mongoose from 'mongoose';

// A discount code that belongs to one customer.
//
// `usedCount` and the redeemed* fields change together, in one atomic update, when an order is placed
// with the coupon, and back again when that order is cancelled (services/coupons.ts).

export const COUPON_CATEGORIES = ['welcome'] as const;
export const COUPON_TYPES = ['percentage', 'fixed'] as const;

const couponSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, uppercase: true, trim: true, unique: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    category: { type: String, enum: COUPON_CATEGORIES, required: true },
    type: { type: String, enum: COUPON_TYPES, required: true },
    // Percent, or taka for a fixed discount.
    value: { type: Number, required: true, min: 1 },
    // Taka. Empty: no limit.
    maxDiscount: { type: Number, min: 1 },
    minPurchase: { type: Number, required: true, min: 0, default: 0 },
    expiresAt: { type: Date, required: true },
    status: { type: String, enum: ['active', 'disabled'], default: 'active' },
    usageLimit: { type: Number, required: true, min: 1, default: 1 },
    usedCount: { type: Number, required: true, min: 0, default: 0 },
    redeemedAt: { type: Date },
    redeemedOrder: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
    // What it took off that order, in taka.
    redeemedDiscount: { type: Number, min: 0 },
  },
  { timestamps: true },
);

// One welcome coupon per customer, whatever is retried.
couponSchema.index({ user: 1 }, { name: 'one_welcome_per_user', unique: true, partialFilterExpression: { category: 'welcome' } });
// A customer's coupons, and the admin list: newest first.
couponSchema.index({ user: 1, createdAt: -1 });
couponSchema.index({ createdAt: -1 });

export default mongoose.model('Coupon', couponSchema);
