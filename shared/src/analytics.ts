// Seller Store Analytics (docs/SELLER_ANALYTICS.md): GET /api/v1/seller/analytics/*, and the platform commission
// that admins set (GET/PUT /api/v1/admin/commission, PATCH /api/v1/admin/sellers/:id/commission).
import type { ApiOk, IsoDate } from './common.ts';
import type { BucketUnit, Change, SalesPoint } from './dashboard.ts';
import type { FulfillmentStatus, PaymentStatus } from './order.ts';

/**
 * 'all' (all time) is only offered by Product Discovery Analytics: from the first event still kept, with no period to
 * compare against.
 */
export type AnalyticsRange = 'today' | 'yesterday' | '7d' | '30d' | '90d' | 'this_month' | 'last_month' | 'this_year' | 'all' | 'custom';

/** Query of every /api/v1/seller/analytics endpoint. `from`/`to` (YYYY-MM-DD, Bangladesh days) only with range=custom. */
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

// ---------- Advanced analytics (/seller/analytics/advanced) ----------

export type CategorySort = 'revenue' | 'units' | 'orders' | 'average';
/** main: each product counted under its top-level category; exact: under the category it is listed in. */
export type CategoryLevel = 'main' | 'exact';

export interface CategoryPerformance {
  /** null: products that are no longer in the shop, or have no category. */
  categoryId: string | null;
  name: string;
  /** From the top-level category down to this one. */
  path: string[];
  /** The shop's products in this category now (archived ones left out). */
  products: number;
  /** Of them (or of products since removed), how many sold in the period. */
  productsSold: number;
  unitsSold: number;
  /** Orders with at least one of these products: an order with two products of the category counts once. */
  orders: number;
  /** Paid for and kept, at the price sold, before coupons. */
  revenue: number;
  /** % of the shop's product sales in the period. */
  share: number;
  /** revenue / products; null with no products listed. */
  averagePerProduct: number | null;
}

export interface CategoryAnalytics {
  period: AnalyticsPeriod;
  sort: CategorySort;
  level: CategoryLevel;
  categories: CategoryPerformance[];
  totals: { revenue: number; unitsSold: number; orders: number; products: number };
}

/** Rows Saturday → Friday, columns 3-hour slots from 12 AM. */
export interface BusyHourCell {
  orders: number;
  /** Seller revenue of those orders that have been paid. */
  sales: number;
}

export interface BusyHours {
  period: AnalyticsPeriod;
  timezone: string;
  /** Saturday first, as the week is laid out in Bangladesh. */
  days: string[];
  /** Start hour of each slot: 0, 3, … 21. */
  slots: number[];
  /** cells[day][slot] */
  cells: BusyHourCell[][];
  totals: BusyHourCell;
  insights: {
    /** Index into days; null without orders. */
    busiestDay: number | null;
    quietestDay: number | null;
    /** Index into slots. */
    busiestSlot: number | null;
    peak: { day: number; slot: number; orders: number } | null;
    /** Orders / hours in the period. */
    averagePerHour: number;
  };
}

export type LocationLevel = 'division' | 'district' | 'city';
export type LocationSort = 'orders' | 'revenue' | 'customers';

export interface LocationRow {
  key: string;
  label: string;
  division: string | null;
  district: string | null;
  city: string | null;
  country: string;
  orders: number;
  customers: number;
  revenue: number;
  share: number;
}

/** One district on the map: at its headquarters town, never a customer's address. */
export interface LocationPoint {
  district: string;
  division: string;
  lat: number;
  lng: number;
  orders: number;
  customers: number;
  revenue: number;
}

export interface LocationAnalytics {
  period: AnalyticsPeriod;
  groupBy: LocationLevel;
  sort: LocationSort;
  filters: { division: string | null; district: string | null; city: string | null };
  summary: {
    orders: number;
    revenue: number;
    customers: number;
    locations: number;
    mostActiveCity: string | null;
    mostActiveDistrict: string | null;
    /** Orders whose address names no recognised Bangladesh district: in the table, not on the map. */
    unmappedOrders: number;
  };
  rows: LocationRow[];
  page: number;
  pages: number;
  total: number;
  points: LocationPoint[];
  options: { divisions: string[]; districts: { name: string; division: string }[]; cities: string[] };
}

export interface CustomerGrowthPoint {
  start: IsoDate;
  end: IsoDate;
  newCustomers: number;
  returningCustomers: number;
  /** All the shop's customers so far, at the end of the bucket. */
  totalCustomers: number;
}

export interface RepeatCustomer {
  /** "Customer 4F2A9C": the same customer always gets the same label in this shop, and it names nobody. */
  label: string;
  orders: number;
  revenue: number;
}

export interface CustomerGrowth {
  period: AnalyticsPeriod;
  unit: BucketUnit;
  summary: {
    /** Customers who have ever bought from the shop, up to the end of the period. */
    totalCustomers: number;
    /** Who bought in the period. */
    activeCustomers: number;
    newCustomers: number;
    returningCustomers: number;
    previousCustomers: number;
    /** Change in active customers against the previous period; null when it had none. */
    growthRate: Change;
    /** % of active customers with 2+ orders in the period; null without customers. */
    repeatPurchaseRate: number | null;
    multiOrderCustomers: number;
    averageOrdersPerCustomer: number;
    averageRevenuePerCustomer: number;
  };
  points: CustomerGrowthPoint[];
  topRepeatCustomers: RepeatCustomer[];
}

export type AnalyticsExportSection =
  | 'categories'
  | 'busy-hours'
  | 'locations'
  | 'customers'
  | 'best-sellers'
  | 'top-sellers'
  | 'cancellations'
  | 'returns'
  | 'promotions';

export type CategoryAnalyticsResponse = ApiOk<{ analytics: CategoryAnalytics }>;
export type BusyHoursResponse = ApiOk<{ analytics: BusyHours }>;
export type LocationAnalyticsResponse = ApiOk<{ analytics: LocationAnalytics }>;
export type CustomerGrowthResponse = ApiOk<{ analytics: CustomerGrowth }>;
