// Shapes of the coupon API (backend/src/controllers/couponController.ts). Dates are ISO strings.
import type { Paged } from './seller.ts';

export type CouponState = 'active' | 'used' | 'expired' | 'disabled';

interface CouponTerms {
  code: string;
  state: CouponState;
  type: 'percentage' | 'fixed';
  /** Percent, or taka for a fixed discount. */
  value: number;
  maxDiscount: number | null;
  minPurchase: number;
  createdAt: string;
  expiresAt: string;
  redeemedAt: string | null;
  redeemedDiscount: number | null;
}

/** A coupon of the signed-in customer. */
export interface Coupon extends CouponTerms {
  id: string;
  category: 'welcome';
  description: string;
  usageLimit: number;
  usedCount: number;
  redeemedOrderId: string | null;
}

/** What a coupon does to the current cart, worked out by the server. */
export interface CouponQuote {
  coupon: Coupon;
  itemsTotal: number;
  discount: number;
  shippingFee: number;
  total: number;
}

/** What new members get; also the rules an admin can change. */
export interface WelcomeOffer {
  discountPercent: number;
  maxDiscount: number;
  minPurchase: number;
  validityDays: number;
}

export interface WelcomeCouponSettings extends WelcomeOffer {
  enabled: boolean;
}

// ---------- Admin ----------

export type CouponFilter = 'all' | 'active' | 'used' | 'expired';

export interface AdminCoupon extends CouponTerms {
  id: string;
  /** Null when the account was deleted. */
  customer: { id: string; name: string; email: string } | null;
  order: { id: string; orderNumber: string } | null;
}

export type AdminCouponPage = Paged & { coupons: AdminCoupon[]; counts: Record<CouponFilter, number> };
