// Seller Store Analytics (docs/SELLER_ANALYTICS.md). The server works out every figure from the orders and knows
// whose shop it is from the access token: there is no way to name another shop here.
import type {
  AnalyticsExportSection,
  AnalyticsOverviewResponse,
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
} from '@shopsphere/shared';
import { request, requestFile } from './client.ts';

const qs = ({ range = '30d', from, to }: AnalyticsQuery, extra: Record<string, string | undefined> = {}) => {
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
  /** One section as a CSV file, with that section's own filters. */
  export: (query: AnalyticsQuery, section: AnalyticsExportSection, extra: Record<string, string | undefined> = {}) =>
    requestFile(`/seller/analytics/export?${qs(query, { section, ...extra })}`),
};

export interface LocationFilters {
  groupBy: LocationLevel;
  sort: LocationSort;
  division?: string;
  district?: string;
  city?: string;
  page: number;
}
