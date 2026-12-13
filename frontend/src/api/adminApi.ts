// Admin-only calls (/api/admin). The server checks the admin role on every request.
import type {
  DashboardRange,
  DashboardStatsResponse,
  ReviewSellerRequest,
  SellerApplicationListResponse,
  SellerApplicationQuery,
  SellerInfoResponse,
} from '@shopsphere/shared';
import { request, send } from './client.ts';

export const adminApi = {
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
};
