// /api/v1/admin/promo-codes: coupon codes that an admin makes and anyone can type in at checkout.
// Customers use them like their welcome coupon: POST /coupons/validate and POST /orders (coupon.ts, order.ts).
import type { ApiOk, FilterOptions, IsoDate, PageOptions, PaginatedResponse } from './common.ts';
import type { OrderStatus } from './order.ts';

export type PromoCodeType = 'percentage' | 'fixed' | 'free_shipping';

/** 'scheduled': starts later. 'used_up': reached its usage limit. 'disabled': switched off by an admin. */
export type PromoCodeState = 'active' | 'scheduled' | 'expired' | 'used_up' | 'disabled';

interface PromoCodeTerms {
  code: string;
  /** For the admins only. */
  description: string;
  type: PromoCodeType;
  /** Percent, or taka for a fixed discount. 0 for free delivery. */
  value: number;
  /** The most a percentage can take off, in taka. null: no limit. */
  maxDiscount: number | null;
  /** The products in the order must cost at least this much, before delivery. */
  minPurchase: number;
  /** For everyone together. null: no limit. */
  usageLimit: number | null;
  perCustomerLimit: number | null;
  /** Only for customers without an earlier order. */
  newCustomersOnly: boolean;
  enabled: boolean;
}

export interface PromoCode extends PromoCodeTerms {
  id: string;
  state: PromoCodeState;
  usedCount: number;
  /** null: right away. */
  startsAt: IsoDate | null;
  /** null: no end. */
  expiresAt: IsoDate | null;
  /** For every product. When false, the three lists below say for which. */
  everything: boolean;
  /**
   * It only takes something off what is in one of these categories (with those below them), is one of these products,
   * or is sold by one of these sellers. Deleted ones are left out: with all three empty and `everything` false, all it
   * was for is gone, and it takes nothing off.
   */
  categories: { id: string; name: string }[];
  products: { id: string; title: string; image: string }[];
  sellers: { id: string; shopName: string }[];
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

/** POST /admin/promo-codes and PUT /admin/promo-codes/:id, which replaces everything. */
export interface SavePromoCodeRequest extends PromoCodeTerms {
  /** Days in Bangladesh, YYYY-MM-DD. The end date is the last day the code works. */
  startDate: string | null;
  endDate: string | null;
  /** Ids. */
  categories: string[];
  products: string[];
  sellers: string[];
}

/** PATCH /admin/promo-codes/:id/status */
export interface SetPromoCodeStatusRequest {
  enabled: boolean;
}

export type PromoCodeFilter = 'all' | PromoCodeState;

/** Query of GET /admin/promo-codes */
export type PromoCodeQuery = FilterOptions<PromoCodeFilter>;

/** GET /admin/promo-codes. Newest first. */
export type PromoCodeListResponse = PaginatedResponse<'promoCodes', PromoCode> & { counts: Record<PromoCodeFilter, number> };

/** GET /admin/promo-codes/:id */
export type PromoCodeResponse = ApiOk<{ promoCode: PromoCode }>;

/** POST, PUT, PATCH */
export type SavePromoCodeResponse = ApiOk<{ message: string; promoCode: PromoCode }>;

/** One of the codes that orders were placed with most. */
export interface TopPromoCode {
  id: string;
  code: string;
  state: PromoCodeState;
  orders: number;
  totalDiscount: number;
}

/** All promo codes together. Like the uses of one code, this leaves out orders that were cancelled as a whole. */
export interface PromoCodeOverview {
  totalCodes: number;
  activeCodes: number;
  expiredCodes: number;
  orders: number;
  totalDiscount: number;
  /** At most five, the most used first. */
  topCodes: TopPromoCode[];
}

/** GET /admin/promo-codes/analytics */
export type PromoCodeOverviewResponse = ApiOk<{ overview: PromoCodeOverview }>;

/** One order placed with the code. Cancelling the whole order takes it away again. */
export interface PromoCodeUsage {
  id: string;
  usedAt: IsoDate;
  /** What the customer saved, in taka. With free delivery: the delivery fee. */
  discount: number;
  /** null when the account was deleted. */
  customer: { id: string; name: string; email: string } | null;
  order: { id: string; orderNumber: string; total: number; status: OrderStatus } | null;
}

export interface PromoCodeStats {
  orders: number;
  customers: number;
  /** What customers saved together. */
  totalDiscount: number;
  /** The totals of the orders placed with it, paid or not. */
  orderValue: number;
}

/** Query of GET /admin/promo-codes/:id/analytics */
export type PromoCodeAnalyticsQuery = PageOptions;

/** GET /admin/promo-codes/:id/analytics */
export type PromoCodeAnalyticsResponse = PaginatedResponse<'usages', PromoCodeUsage> & { promoCode: PromoCode; stats: PromoCodeStats };
