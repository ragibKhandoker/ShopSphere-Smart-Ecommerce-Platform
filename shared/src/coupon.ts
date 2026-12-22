// /api/v1/coupons and /api/v1/admin/coupons
import type { ApiOk, FilterOptions, IsoDate, PaginatedResponse } from './common.ts';
import type { CartLine, CurrentPrice } from './order.ts';
import type { PromoCodeType } from './promoCode.ts';

export type CouponState = 'active' | 'used' | 'expired' | 'disabled';

interface CouponTerms {
  code: string;
  state: CouponState;
  type: 'percentage' | 'fixed';
  /** Percent, or taka for a fixed discount. */
  value: number;
  maxDiscount: number | null;
  minPurchase: number;
  createdAt: IsoDate;
  expiresAt: IsoDate;
  redeemedAt: IsoDate | null;
  redeemedDiscount: number | null;
}

/** A coupon of the signed-in customer. */
export interface Coupon extends CouponTerms {
  id: string;
  category: 'welcome' | 'referral';
  /** Referral coupons: for inviting a friend (referrer), or for joining through a link (friend). null for the others. */
  referralRole: 'referrer' | 'friend' | null;
  description: string;
  usageLimit: number;
  usedCount: number;
  redeemedOrderId: string | null;
}

/** GET /coupons/my-coupons. Newest first. */
export type CouponListResponse = ApiOk<{ coupons: Coupon[] }>;

/** GET /coupons/:id */
export type CouponResponse = ApiOk<{ coupon: Coupon }>;

/** POST /coupons/validate */
export interface ValidateCouponRequest {
  code: string;
  items: CartLine[];
}

/** A welcome coupon or a promo code, as far as the customer needs to know it. */
export interface AppliedCoupon {
  code: string;
  type: PromoCodeType;
  /** In words: "20% off, up to ৳800." */
  description: string;
}

/** What a coupon does to the current cart, worked out by the server. */
export interface CouponQuote {
  coupon: AppliedCoupon;
  /** What the products cost now. */
  prices: CurrentPrice[];
  itemsTotal: number;
  discount: number;
  shippingFee: number;
  /** The delivery fee that the coupon saves; `shippingFee` is 0 then. */
  shippingDiscount: number;
  total: number;
}

export type ValidateCouponResponse = ApiOk<CouponQuote>;

/** What new members get. */
export interface WelcomeOffer {
  discountPercent: number;
  /** The most one coupon can take off, in taka. */
  maxDiscount: number;
  /** The products in the order must cost at least this much, before delivery. */
  minPurchase: number;
  validityDays: number;
}

/** GET /coupons/welcome-offer. null: nothing right now. */
export type WelcomeOfferResponse = ApiOk<{ offer: WelcomeOffer | null }>;

// ---------- Admin ----------

/** The rules an admin can change; also the body of PUT /admin/coupons/settings. */
export interface WelcomeCouponSettings extends WelcomeOffer {
  /** Off: new members get the welcome email without a coupon. */
  enabled: boolean;
}

/** GET /admin/coupons/settings */
export type CouponSettingsResponse = ApiOk<{ settings: WelcomeCouponSettings }>;

/** PUT /admin/coupons/settings */
export type SaveCouponSettingsResponse = ApiOk<{ message: string; settings: WelcomeCouponSettings }>;

export type CouponFilter = 'all' | 'active' | 'used' | 'expired';

/** Query of GET /admin/coupons */
export type AdminCouponQuery = FilterOptions<CouponFilter>;

export interface AdminCoupon extends CouponTerms {
  id: string;
  /** null when the account was deleted. */
  customer: { id: string; name: string; email: string } | null;
  order: { id: string; orderNumber: string } | null;
}

/** GET /admin/coupons */
export type AdminCouponListResponse = PaginatedResponse<'coupons', AdminCoupon> & { counts: Record<CouponFilter, number> };
