// Seller Store Analytics (docs/SELLER_ANALYTICS.md). The server works out every figure from the orders and knows
// whose shop it is from the access token: there is no way to name another shop here.
import type {
  AnalyticsExportSection,
  AnalyticsOverviewResponse,
  BestSellerSort,
  BestSellersResponse,
  CancelInitiator,
  CancellationAnalyticsResponse,
  ProductTrendsResponse,
  PromotionAnalyticsResponse,
  PromotionFilter,
  ReturnAnalyticsResponse,
  ReturnStatus,
  TopSellerSort,
  TopSellersResponse,
  BusyHoursResponse,
  CategoryAnalyticsResponse,
  CategoryLevel,
  CategorySort,
  CustomerGrowthResponse,
  LocationAnalyticsResponse,
  LocationLevel,
  LocationSort,
  AnalyticsQuery,
  FinancialBreakdownResponse,
  OrderDistributionResponse,
  RecentOrdersResponse,
  SalesTrendResponse,
  TopProductSort,
  TopProductsResponse,
  DiscoveryDevice,
  DiscoveryExportSection,
  DiscoveryOverviewResponse,
  FailedSearchResponse,
  FailedSearchSort,
  ProductViewResponse,
  ProductViewSort,
  ProductViewSource,
  WishlistAnalyticsResponse,
  WishlistAnalyticsSort,
} from '@shopsphere/shared';
import { request, requestFile } from './client.ts';

export const qs = ({ range = '30d', from, to }: AnalyticsQuery, extra: Record<string, string | undefined> = {}) => {
  const q = new URLSearchParams({ range });
  for (const [k, v] of Object.entries(extra)) if (v) q.set(k, v);
  if (range === 'custom') {
    if (from) q.set('from', from);
    if (to) q.set('to', to);
  }
  return q.toString();
};

export const sellerAnalyticsApi = {
  overview: (query: AnalyticsQuery) => request<AnalyticsOverviewResponse>(`/seller/analytics/overview?${qs(query)}`),
  sales: (query: AnalyticsQuery) => request<SalesTrendResponse>(`/seller/analytics/sales?${qs(query)}`),
  orders: (query: AnalyticsQuery) => request<OrderDistributionResponse>(`/seller/analytics/orders?${qs(query)}`),
  financials: (query: AnalyticsQuery) => request<FinancialBreakdownResponse>(`/seller/analytics/financial-breakdown?${qs(query)}`),
  topProducts: (query: AnalyticsQuery, sort: TopProductSort) =>
    request<TopProductsResponse>(`/seller/analytics/top-products?${qs(query, { sort })}`),
  recentOrders: (query: AnalyticsQuery) => request<RecentOrdersResponse>(`/seller/analytics/recent-orders?${qs(query)}`),

  // Advanced analytics (/seller/analytics/advanced)
  categories: (query: AnalyticsQuery, sort: CategorySort, level: CategoryLevel) =>
    request<CategoryAnalyticsResponse>(`/seller/analytics/categories?${qs(query, { sort, level })}`),
  busyHours: (query: AnalyticsQuery) => request<BusyHoursResponse>(`/seller/analytics/busy-hours?${qs(query)}`),
  locations: (query: AnalyticsQuery, f: LocationFilters) =>
    request<LocationAnalyticsResponse>(`/seller/analytics/locations?${qs(query, { ...f, page: String(f.page) })}`),
  customerGrowth: (query: AnalyticsQuery) => request<CustomerGrowthResponse>(`/seller/analytics/customer-growth?${qs(query)}`),

  // Performance analytics (/seller/analytics/performance)
  bestSellers: (query: AnalyticsQuery, f: RankingFilters<BestSellerSort>) =>
    request<BestSellersResponse>(`/seller/analytics/best-sellers?${qs(query, { ...f, page: String(f.page), limit: String(f.limit) })}`),
  topSellers: (query: AnalyticsQuery, f: RankingFilters<TopSellerSort>) =>
    request<TopSellersResponse>(`/seller/analytics/top-sellers?${qs(query, { ...f, page: String(f.page), limit: String(f.limit) })}`),
  /** Up to five of the shop's own products, bucket by bucket. */
  productTrends: (query: AnalyticsQuery, products: string[]) =>
    request<ProductTrendsResponse>(`/seller/analytics/product-trends?${qs(query, { products: products.join(',') })}`),
  cancellations: (query: AnalyticsQuery, f: CancellationFilters) => request<CancellationAnalyticsResponse>(`/seller/analytics/cancellations?${qs(query, { ...f })}`),
  returns: (query: AnalyticsQuery, f: ReturnFilters) => request<ReturnAnalyticsResponse>(`/seller/analytics/returns?${qs(query, { ...f })}`),
  promotions: (query: AnalyticsQuery, type: PromotionFilter) => request<PromotionAnalyticsResponse>(`/seller/analytics/promotions?${qs(query, { type })}`),

  // Product discovery (/seller/analytics/product-discovery, docs/PRODUCT_DISCOVERY_ANALYTICS.md)
  discoveryOverview: (query: AnalyticsQuery) => request<DiscoveryOverviewResponse>(`/seller/analytics/product-discovery-overview?${qs(query)}`),
  failedSearches: (query: AnalyticsQuery, f: FailedSearchFilters) =>
    request<FailedSearchResponse>(`/seller/analytics/failed-searches?${qs(query, { ...f, page: String(f.page), limit: String(f.limit) })}`),
  productViews: (query: AnalyticsQuery, f: ProductViewFilters) =>
    request<ProductViewResponse>(`/seller/analytics/product-views?${qs(query, { ...f, page: String(f.page), limit: String(f.limit) })}`),
  wishlists: (query: AnalyticsQuery, f: WishlistFilters) =>
    request<WishlistAnalyticsResponse>(`/seller/analytics/wishlists?${qs(query, { ...f, page: String(f.page), limit: String(f.limit) })}`),
  /** A product discovery section as CSV, with its filters. */
  exportDiscovery: (query: AnalyticsQuery, section: DiscoveryExportSection, extra: Record<string, string | undefined> = {}) =>
    requestFile(`/seller/analytics/product-discovery-export?${qs(query, { section, ...extra })}`),

  /** One section as a CSV file, with that section's own filters. */
  export: (query: AnalyticsQuery, section: AnalyticsExportSection, extra: Record<string, string | undefined> = {}) =>
    requestFile(`/seller/analytics/export?${qs(query, { section, ...extra })}`),
};

export interface FailedSearchFilters {
  sort: FailedSearchSort;
  category?: string;
  q?: string;
  device?: DiscoveryDevice;
  page: number;
  limit: number;
}
export interface ProductViewFilters {
  sort: ProductViewSort;
  product?: string;
  category?: string;
  device?: DiscoveryDevice;
  source?: ProductViewSource;
  page: number;
  limit: number;
}
export interface WishlistFilters {
  sort: WishlistAnalyticsSort;
  product?: string;
  category?: string;
  page: number;
  limit: number;
}

export interface LocationFilters {
  groupBy: LocationLevel;
  sort: LocationSort;
  division?: string;
  district?: string;
  city?: string;
  page: number;
}

export interface RankingFilters<S extends string> {
  sort: S;
  category?: string;
  page: number;
  limit: number;
}
export interface CancellationFilters {
  by?: CancelInitiator;
  product?: string;
  category?: string;
}
export interface ReturnFilters {
  status?: ReturnStatus;
  product?: string;
  category?: string;
}
