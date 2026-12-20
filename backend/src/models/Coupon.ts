import type { PromoCodeType } from '@shopsphere/shared';
import mongoose from 'mongoose';

// Discount codes. In one collection, so that the unique index on the code covers every kind:
//
// - 'welcome' belongs to one customer. `usedCount` and the redeemed* fields change together, in one atomic
//   update, when an order is placed with it, and back again when that order is cancelled (services/coupons.ts).
// - 'referral' works the same way. It is for inviting a friend or for joining through a friend's link
//   (services/referralRewards.ts).
// - 'promo' is made by an admin for anyone to type in (services/promoCodes.ts). Who used it for which order
//   is in CouponUsage; `usedCount` counts those.

export const COUPON_CATEGORIES = ['welcome', 'referral', 'promo'] as const;
export const COUPON_TYPES = ['percentage', 'fixed', 'free_shipping'] as const satisfies readonly PromoCodeType[];

// (While a promo code is being edited, `this` is the query, which has no category.)
function isPersonal(this: { category?: string }) {
  return this.category === 'welcome' || this.category === 'referral';
}

const couponSchema = new mongoose.Schema(
  {
    code: { type: String, required: true, uppercase: true, trim: true, unique: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: isPersonal },
    category: { type: String, enum: COUPON_CATEGORIES, required: true },
    type: { type: String, enum: COUPON_TYPES, required: true },
    // Percent, or taka for a fixed discount. 0 for free delivery.
    value: { type: Number, required: true, min: 0 },
    // Taka. Empty: no limit.
    maxDiscount: { type: Number, min: 1 },
    minPurchase: { type: Number, required: true, min: 0, default: 0 },
    // A promo code may go on without an end.
    expiresAt: { type: Date, required: isPersonal },
    status: { type: String, enum: ['active', 'disabled'], default: 'active' },
    // null: no limit (promo codes only).
    usageLimit: { type: Number, min: 1, default: 1 },
    usedCount: { type: Number, required: true, min: 0, default: 0 },
    redeemedAt: { type: Date },
    redeemedOrder: { type: mongoose.Schema.Types.ObjectId, ref: 'Order' },
    // What it took off that order, in taka.
    redeemedDiscount: { type: Number, min: 0 },

    // ---------- Referral coupons only ----------
    referral: { type: mongoose.Schema.Types.ObjectId, ref: 'Referral' },
    referralRole: { type: String, enum: ['referrer', 'friend'] },
    // When the owner was told that it is about to expire.
    remindedAt: { type: Date },

    // ---------- Promo codes only ----------
    description: { type: String },
    startsAt: { type: Date },
    // null: no limit.
    perCustomerLimit: { type: Number, min: 1 },
    newCustomersOnly: { type: Boolean },
    // What it takes something off. All three empty: everything.
    categories: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Category' }], default: undefined },
    products: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Product' }], default: undefined },
    sellers: { type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }], default: undefined },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

// One welcome coupon per customer, whatever is retried.
couponSchema.index({ user: 1 }, { name: 'one_welcome_per_user', unique: true, partialFilterExpression: { category: 'welcome' } });
// One coupon per referral and side, whatever is retried.
couponSchema.index({ referral: 1, referralRole: 1 }, { name: 'one_per_referral_side', unique: true, partialFilterExpression: { category: 'referral' } });
couponSchema.index({ expiresAt: 1 }, { name: 'referral_expiry', partialFilterExpression: { category: 'referral' } });
// A customer's coupons, and the admin list: newest first.
couponSchema.index({ user: 1, createdAt: -1 });
couponSchema.index({ createdAt: -1 });
couponSchema.index({ category: 1, createdAt: -1 });

export default mongoose.model('Coupon', couponSchema);
