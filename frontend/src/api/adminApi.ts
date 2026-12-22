// Admin-only calls (/api/v1/admin). The server checks the admin role on every request.
import type {
  CommissionSettingsResponse,
  DashboardRange,
  DashboardStatsResponse,
  AnalyticsQuery,
  DiscoveryExportSection,
  DiscoveryOverviewResponse,
  FailedSearchResponse,
  ProductViewResponse,
  WishlistAnalyticsResponse,
  ReviewSellerRequest,
  SellerApplicationListResponse,
  SellerApplicationQuery,
  SellerCommissionResponse,
  SellerInfoResponse,
  UpdateCommissionRequest,
  UpdateSellerCommissionRequest,
} from '@shopsphere/shared';
import { request, requestFile, send } from './client.ts';
import { qs, type FailedSearchFilters, type ProductViewFilters, type WishlistFilters } from './sellerAnalyticsApi.ts';

export const adminApi = {
  /** Every failed search on ShopSphere (docs/PRODUCT_DISCOVERY_ANALYTICS.md): for admins only. */
  failedSearches: (query: AnalyticsQuery, f: FailedSearchFilters) =>
    request<FailedSearchResponse>(`/admin/analytics/failed-searches?${qs(query, { ...f, page: String(f.page), limit: String(f.limit) })}`),
  exportFailedSearches: (query: AnalyticsQuery, f: Omit<FailedSearchFilters, 'page' | 'limit'>) =>
    requestFile(`/admin/analytics/failed-searches/export?${qs(query, { ...f })}`),
  /** Product analytics for the whole platform (/admin/product-analytics): headline figures, most viewed, most wishlisted. */
  productOverview: (query: AnalyticsQuery) => request<DiscoveryOverviewResponse>(`/admin/analytics/product-overview?${qs(query)}`),
  mostViewed: (query: AnalyticsQuery, f: ProductViewFilters) =>
    request<ProductViewResponse>(`/admin/analytics/most-viewed?${qs(query, { ...f, page: String(f.page), limit: String(f.limit) })}`),
  mostWishlisted: (query: AnalyticsQuery, f: WishlistFilters) =>
    request<WishlistAnalyticsResponse>(`/admin/analytics/most-wishlisted?${qs(query, { ...f, page: String(f.page), limit: String(f.limit) })}`),
  exportProducts: (query: AnalyticsQuery, section: DiscoveryExportSection, extra: Record<string, string | undefined> = {}) =>
    requestFile(`/admin/analytics/product-export?${qs(query, { section, ...extra })}`),

  /** Every dashboard number for one date range, computed on the server from real orders and users. */
  dashboardStats: (range: DashboardRange) =>
    request<DashboardStatsResponse>(`/admin/dashboard/stats?range=${encodeURIComponent(range)}`),

  /** Seller accounts in one review state, with how many are in each state. */
  sellers: (params: SellerApplicationQuery & Required<Pick<SellerApplicationQuery, 'status'>>) => {
    const q = new URLSearchParams({ status: params.status, page: String(params.page ?? 1) });
    if (params.search) q.set('search', params.search);
    return request<SellerApplicationListResponse>(`/admin/sellers?${q}`);
  },

  /** Approve a shop (its products go on sale) or reject it with a reason the seller sees. */
  reviewSeller: (id: string, status: ReviewSellerRequest['status'], reason = '') =>
    send<SellerInfoResponse>('PATCH', `/admin/sellers/${encodeURIComponent(id)}/status`, {
      status,
      reason,
    } satisfies ReviewSellerRequest),

  /** The platform commission new orders record on each seller's part (docs/SELLER_ANALYTICS.md). */
  commission: () => request<CommissionSettingsResponse>('/admin/commission'),
  updateCommission: (platformRate: number) =>
    send<CommissionSettingsResponse>('PUT', '/admin/commission', { platformRate } satisfies UpdateCommissionRequest),
  /** A shop's own rate; null puts it back on the platform rate. Orders already placed keep theirs. */
  setSellerCommission: (id: string, rate: number | null) =>
    send<SellerCommissionResponse>('PATCH', `/admin/sellers/${encodeURIComponent(id)}/commission`, { rate } satisfies UpdateSellerCommissionRequest),
};
