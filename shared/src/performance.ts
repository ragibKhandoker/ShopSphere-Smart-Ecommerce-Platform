// Seller Performance Analytics (docs/SELLER_PERFORMANCE_ANALYTICS.md): best and top sellers, cancellations, returns and
// promotions. GET /api/v1/seller/analytics/{best-sellers,top-sellers,product-trends,cancellations,returns,promotions}.
import type { AnalyticsPeriod } from './analytics.ts';
import type { CampaignStatus, CampaignType } from './campaign.ts';
import type { CancelReason, CancelRole } from './cancellation.ts';
import type { ApiOk, IsoDate } from './common.ts';
import type { BucketUnit, Change } from './dashboard.ts';
import type { FulfillmentStatus } from './order.ts';
import type { PromoCodeType } from './promoCode.ts';
import type { ReturnReason, ReturnStatus } from './returns.ts';

/** A category to filter by: the shop's own products' categories. */
export interface FilterCategory {
  id: string;
  name: string;
}

/** A product to filter by or compare. */
export interface FilterProduct {
  id: string;
  title: string;
}

// ---------- Products ----------

export type BestSellerSort = 'units' | 'revenue' | 'orders' | 'growth';
export type TopSellerSort = 'revenue' | 'units' | 'orders' | 'return_rate' | 'growth';

/**
 * One product's sales in the period. Only paid orders (Cash on Delivery: once the payment is recorded), on the day
 * they were paid; cancelled and returned units left out.
 */
export interface ProductPerformance {
  productId: string;
  title: string;
  image: string;
  /** null when the product is no longer the shop's. */
  slug: string | null;
  /** The category it is listed in; null without one, or when the product is gone. */
  category: string | null;
  /** Paid for and kept: quantity − cancelled − returned. */
  unitsSold: number;
  /** Came back in completed returns. */
  returnedUnits: number;
  /** Orders with the product (several of it in one order count once). */
  orders: number;
  /** unitsSold × the price it sold for, before coupons. */
  revenue: number;
  /** % of the shop's product sales in the period. */
  share: number;
  /** Sales ÷ units of everything paid for and not cancelled (returned units included); null without units. */
  averagePrice: number | null;
  /** returned ÷ (sold + returned) × 100; null without units. */
  returnRate: number | null;
  /** null when the product is no longer the shop's. */
  stock: number | null;
  /** null without reviews. */
  rating: number | null;
  reviews: number;
  previousUnits: number;
  previousRevenue: number;
  /** % change against the previous period; null when it sold nothing then. */
  unitsGrowth: Change;
  revenueGrowth: Change;
}

export interface ProductRanking<S extends string> {
  period: AnalyticsPeriod;
  sort: S;
  category: string | null;
  products: ProductPerformance[];
  page: number;
  pages: number;
  /** Products that sold in the period. */
  total: number;
  totals: { unitsSold: number; returnedUnits: number; revenue: number; orders: number };
  categories: FilterCategory[];
}

export type BestSellers = ProductRanking<BestSellerSort>;
export type TopSellers = ProductRanking<TopSellerSort>;

export interface ProductTrendPoint {
  start: IsoDate;
  end: IsoDate;
  unitsSold: number;
  revenue: number;
}

/** GET /api/v1/seller/analytics/product-trends?products=a,b: the chosen products (up to 5), day by day or week by week. */
export interface ProductTrends {
  period: AnalyticsPeriod;
  unit: BucketUnit;
  products: (FilterProduct & { points: ProductTrendPoint[]; unitsSold: number; revenue: number })[];
}

// ---------- Cancellations ----------

/** Who wanted it: a request the shop or ShopSphere agreed to is the customer's. */
export type CancelInitiator = CancelRole;

export interface Breakdown<K extends string = string> {
  key: K;
  label: string;
  /** Cancellations or returns. */
  count: number;
  units: number;
  /** Value of the items, at the price they were sold for. */
  value: number;
}

export interface CancellationProduct extends FilterProduct {
  image: string;
  category: string | null;
  orderedUnits: number;
  cancelledUnits: number;
  /** cancelledUnits ÷ orderedUnits × 100. */
  rate: number | null;
  value: number;
}

export interface CancellationPoint {
  start: IsoDate;
  end: IsoDate;
  orders: number;
  cancelledOrders: number;
  rate: number | null;
}

export interface CancellationFigures {
  /** Orders placed in the period with the shop's products (in the filter). */
  orders: number;
  /** Of them, nothing of the shop's items went ahead. */
  cancelledOrders: number;
  /** Some of the shop's items were cancelled, the rest went ahead. */
  partlyCancelledOrders: number;
  /** cancelledOrders ÷ orders × 100; null without orders. */
  rate: number | null;
}

export interface CancellationAnalytics {
  period: AnalyticsPeriod;
  filters: { by: CancelInitiator | null; product: string | null; category: string | null };
  current: CancellationFigures;
  previous: CancellationFigures;
  /** Rate change in percentage points; null when there was no rate before. */
  rateChange: number | null;
  /** Each time items were cancelled (an order can be cancelled bit by bit). */
  cancellations: number;
  cancelledUnits: number;
  /** Value of the cancelled items: before payment (never paid) and after (refunded). */
  impact: { total: number; beforePayment: number; refunded: number };
  byInitiator: Breakdown<CancelInitiator>[];
  byReason: Breakdown<CancelReason>[];
  /** The status of the shop's package when it was cancelled. */
  byStatus: Breakdown<FulfillmentStatus>[];
  byCategory: Breakdown[];
  products: CancellationProduct[];
  trend: CancellationPoint[];
  unit: BucketUnit;
  insights: {
    mostCancelledProduct: string | null;
    commonestReason: string | null;
    /** The day, week or month with the highest rate. */
    worstPeriod: { start: IsoDate; end: IsoDate; rate: number } | null;
    /** % of cancellations the shop made itself. */
    sellerShare: number | null;
  };
  options: { products: FilterProduct[]; categories: FilterCategory[] };
}

// ---------- Returns ----------

export interface ReturnProduct extends FilterProduct {
  image: string;
  category: string | null;
  /** Paid for and not cancelled, returned ones included. */
  soldUnits: number;
  returnedUnits: number;
  /** returned ÷ sold × 100. */
  rate: number | null;
}

export interface ReturnPoint {
  start: IsoDate;
  end: IsoDate;
  soldUnits: number;
  returnedUnits: number;
  rate: number | null;
}

export interface ReturnFigures {
  soldUnits: number;
  returnedUnits: number;
  /** returned ÷ sold × 100 (units). */
  rate: number | null;
  orders: number;
  ordersWithReturns: number;
  /** Orders with a completed return ÷ orders × 100. */
  orderRate: number | null;
}

export interface ReturnAnalytics {
  period: AnalyticsPeriod;
  filters: { status: ReturnStatus | null; product: string | null; category: string | null };
  current: ReturnFigures;
  previous: ReturnFigures;
  requests: { total: number; requested: number; approved: number; rejected: number; completed: number };
  /** What the customers of these orders got (or get) back. */
  refunds: {
    /** For completed returns: the items less their share of the coupon. */
    returns: number;
    /** For items cancelled after payment: no item came back. */
    withoutReturn: number;
  };
  byReason: Breakdown<ReturnReason>[];
  byStatus: Breakdown<ReturnStatus>[];
  byCategory: (Breakdown & { soldUnits: number; rate: number | null })[];
  products: ReturnProduct[];
  trend: ReturnPoint[];
  unit: BucketUnit;
  insights: {
    mostReturned: string | null;
    highestRate: string | null;
    lowestRate: string | null;
    worstCategory: string | null;
  };
  options: { products: FilterProduct[]; categories: FilterCategory[] };
}

// ---------- Promotions ----------

/** Coupons are made by ShopSphere (welcome, referral and promo codes); campaigns are ShopSphere's sales. */
export type PromotionKind = 'coupon' | 'campaign';
export type PromotionFilter = PromotionKind | 'all';

export interface PromotionRow {
  key: string;
  kind: PromotionKind;
  /** The code, or the campaign's name. */
  name: string;
  /** Coupon: 'percentage' | 'fixed'; campaign: its type. */
  type: PromoCodeType | CampaignType;
  /** Coupons: 'welcome' | 'referral' | 'promo'. */
  category: string | null;
  status: 'active' | 'disabled' | 'expired' | CampaignStatus | 'unknown';
  orders: number;
  units: number;
  /** Coupon: the shop's sales in those orders. Campaign: its lines only. */
  sales: number;
  discount: number;
  averageOrderValue: number | null;
  /** % of the shop's sales in the period. */
  share: number;
}

export interface PromotionSide {
  orders: number;
  revenue: number;
  units: number;
  discount: number;
  averageOrderValue: number | null;
  averageDiscount: number | null;
}

export interface PromotionPoint {
  start: IsoDate;
  end: IsoDate;
  promoRevenue: number;
  otherRevenue: number;
  discount: number;
}

export interface PromotionAnalytics {
  period: AnalyticsPeriod;
  type: PromotionFilter;
  summary: {
    orders: number;
    promoOrders: number;
    /** promoOrders ÷ orders × 100. */
    promoRate: number | null;
    previousPromoRate: number | null;
    promoRevenue: number;
    otherRevenue: number;
    /** Coupon shares plus campaign price cuts. */
    discount: number;
    couponDiscount: number;
    campaignDiscount: number;
    averageDiscount: number | null;
  };
  promo: PromotionSide;
  other: PromotionSide;
  promotions: PromotionRow[];
  trend: PromotionPoint[];
  unit: BucketUnit;
  insights: {
    mostUsed: string | null;
    topRevenue: string | null;
    topDiscount: string | null;
    topAverageOrder: string | null;
    bestProduct: string | null;
  };
}

export type BestSellersResponse = ApiOk<{ analytics: BestSellers }>;
export type TopSellersResponse = ApiOk<{ analytics: TopSellers }>;
export type ProductTrendsResponse = ApiOk<{ analytics: ProductTrends }>;
export type CancellationAnalyticsResponse = ApiOk<{ analytics: CancellationAnalytics }>;
export type ReturnAnalyticsResponse = ApiOk<{ analytics: ReturnAnalytics }>;
export type PromotionAnalyticsResponse = ApiOk<{ analytics: PromotionAnalytics }>;
