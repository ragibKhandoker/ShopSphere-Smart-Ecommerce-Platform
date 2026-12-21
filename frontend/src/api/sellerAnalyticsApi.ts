// Seller Store Analytics (docs/SELLER_ANALYTICS.md). The server works out every figure from the orders and knows
// whose shop it is from the access token: there is no way to name another shop here.
import type {
  AnalyticsOverviewResponse,
  AnalyticsQuery,
  FinancialBreakdownResponse,
  OrderDistributionResponse,
  RecentOrdersResponse,
  SalesTrendResponse,
  TopProductSort,
  TopProductsResponse,
} from '@shopsphere/shared';
import { request } from './client.ts';

const qs = ({ range = '30d', from, to }: AnalyticsQuery, extra: Record<string, string> = {}) => {
  const q = new URLSearchParams({ range, ...extra });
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
};
