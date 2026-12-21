// Seller Store Analytics (docs/SELLER_ANALYTICS.md): GET /api/seller/analytics/*, and the platform commission
// that admins set (GET/PUT /api/admin/commission, PATCH /api/admin/sellers/:id/commission).
import type { ApiOk, IsoDate } from './common.ts';
import type { BucketUnit, Change, SalesPoint } from './dashboard.ts';
import type { FulfillmentStatus, PaymentStatus } from './order.ts';

export type AnalyticsRange = 'today' | 'yesterday' | '7d' | '30d' | '90d' | 'this_month' | 'last_month' | 'this_year' | 'custom';

/** Query of every /api/seller/analytics endpoint. `from`/`to` (YYYY-MM-DD, Bangladesh days) only with range=custom. */
export interface AnalyticsQuery {
  range?: AnalyticsRange;
  from?: string;
  to?: string;
}

export interface AnalyticsPeriod {
  range: AnalyticsRange;
  /** Bangladesh time; start included, end excluded. */
  start: IsoDate;
  end: IsoDate;
  previousStart: IsoDate;
  previousEnd: IsoDate;
  /** First and last day, YYYY-MM-DD. */
  firstDay: string;
  lastDay: string;
  previousFirstDay: string;
  previousLastDay: string;
  unit: BucketUnit;
  timezone: string;
}

/** Money of one period, in taka with 2 decimals. */
export interface MoneyFigures {
  /** Paid-for value of the seller's items, at the price they were sold for, before coupons and refunds. */
  grossSales: number;
  /** The seller's share of coupons on those orders. */
  discounts: number;
  /** Value of items given back to customers after they had paid. */
  refunds: number;
  /** grossSales − discounts − refunds: what customers paid for the seller's items and kept. */
  sellerRevenue: number;
  /** The commission recorded on each order part, applied to its revenue. */
  platformFees: number;
  /** Nothing else is deducted on ShopSphere today: always 0, shown so the sum is complete. */
  otherDeductions: number;
  /** sellerRevenue − platformFees − otherDeductions. */
  netEarnings: number;
  /** Paid orders with revenue left (not fully cancelled or refunded): what AOV divides by. */
  eligibleOrders: number;
  /** sellerRevenue / eligibleOrders. */
  averageOrderValue: number;
  /** platformFees / sellerRevenue, in %. null without revenue. */
  effectiveFeeRate: number | null;
  /** Orders with at least one refund. */
  refundedOrders: number;
}

export interface OrderFigures {
  /** Orders placed in the period that contain the seller's products. */
  total: number;
  completed: number;
  pending: number;
  cancelled: number;
}

export interface Compared<T> {
  current: T;
  previous: T;
}

export interface AnalyticsOverview {
  period: AnalyticsPeriod;
  money: Compared<MoneyFigures>;
  orders: Compared<OrderFigures>;
  changes: {
    sales: Change;
    orders: Change;
    averageOrderValue: Change;
    platformFees: Change;
    netEarnings: Change;
  };
  commission: {
    /** The rate that new orders of this shop get, in %. */
    currentRate: number;
    /** Where it comes from: the shop's own rate or the platform's. */
    source: 'seller' | 'platform';
    /** Paid orders in the period whose part has no recorded rate (placed before commissions were recorded): no fee on them. */
    ordersWithoutRate: number;
  };
}

export interface SalesTrend {
  period: AnalyticsPeriod;
  unit: BucketUnit;
  /** revenue = seller revenue of the bucket; orders = eligible paid orders. */
  points: SalesPoint[];
  total: number;
  orders: number;
}

/** Groups of the seller's part status, in the order they are shown. */
export type AnalyticsOrderGroup = 'pending' | 'processing' | 'shipping' | 'delivery_failed' | 'delivered' | 'cancelled' | 'returned';

export interface OrderDistribution {
  period: AnalyticsPeriod;
  total: number;
  byGroup: Record<AnalyticsOrderGroup, number>;
  /** The real statuses inside each group. */
  byStatus: Partial<Record<FulfillmentStatus, number>>;
  /** Orders of the period with a refund for the seller's items. */
  refunded: number;
}

export interface FinancialBreakdown {
  period: AnalyticsPeriod;
  current: MoneyFigures;
  previous: MoneyFigures;
}

export type TopProductSort = 'revenue' | 'units' | 'orders';

export interface TopProduct {
  productId: string;
  title: string;
  image: string;
  slug: string | null;
  /** Units paid for and kept. */
  unitsSold: number;
  /** At the price sold, before coupons. */
  revenue: number;
  orders: number;
  /** null when the product no longer exists. */
  stock: number | null;
  /** Share of the shop's product sales in the period, in %. */
  share: number;
}

export interface TopProducts {
  period: AnalyticsPeriod;
  sort: TopProductSort;
  products: TopProduct[];
}

export interface AnalyticsRecentOrder {
  id: string;
  orderNumber: string;
  createdAt: IsoDate;
  items: { title: string; image: string; quantity: number }[];
  itemCount: number;
  /** The seller's own part: their items less their coupon share. Never the customer's whole order. */
  amount: number;
  status: FulfillmentStatus;
  paymentStatus: PaymentStatus;
}

export interface RecentOrders {
  period: AnalyticsPeriod;
  orders: AnalyticsRecentOrder[];
}

export type AnalyticsOverviewResponse = ApiOk<{ analytics: AnalyticsOverview }>;
export type SalesTrendResponse = ApiOk<{ analytics: SalesTrend }>;
export type OrderDistributionResponse = ApiOk<{ analytics: OrderDistribution }>;
export type FinancialBreakdownResponse = ApiOk<{ analytics: FinancialBreakdown }>;
export type TopProductsResponse = ApiOk<{ analytics: TopProducts }>;
export type RecentOrdersResponse = ApiOk<{ analytics: RecentOrders }>;

// ---------- Commission (admins) ----------

export interface CommissionSettings {
  /** % of a seller's revenue (after coupons and refunds) that new orders record as the platform fee. */
  platformRate: number;
  updatedAt: IsoDate | null;
  /** Shops with a rate of their own. */
  sellersWithOwnRate: number;
}

export type CommissionSettingsResponse = ApiOk<{ commission: CommissionSettings }>;

export interface UpdateCommissionRequest {
  platformRate: number;
}

/** null: back to the platform's rate. */
export interface UpdateSellerCommissionRequest {
  rate: number | null;
}

export type SellerCommissionResponse = ApiOk<{ message: string; sellerId: string; rate: number | null; effectiveRate: number }>;
