// Admin-only calls (/api/admin). The server checks the admin role on every request.
import type {
  CommissionSettingsResponse,
  DashboardRange,
  DashboardStatsResponse,
  AnalyticsQuery,
  FailedSearchResponse,
  ReviewSellerRequest,
  SellerApplicationListResponse,
  SellerApplicationQuery,
  SellerCommissionResponse,
  SellerInfoResponse,
  UpdateCommissionRequest,
  UpdateSellerCommissionRequest,
} from '@shopsphere/shared';
import { request, requestFile, send } from './client.ts';
import { qs, type FailedSearchFilters } from './sellerAnalyticsApi.ts';

export const adminApi = {
  /** Every failed search on ShopSphere (docs/PRODUCT_DISCOVERY_ANALYTICS.md): for admins only. */
  failedSearches: (query: AnalyticsQuery, f: FailedSearchFilters) =>
    request<FailedSearchResponse>(`/admin/analytics/failed-searches?${qs(query, { ...f, page: String(f.page), limit: String(f.limit) })}`),
  exportFailedSearches: (query: AnalyticsQuery, f: Omit<FailedSearchFilters, 'page' | 'limit'>) =>
    requestFile(`/admin/analytics/failed-searches/export?${qs(query, { ...f })}`),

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
