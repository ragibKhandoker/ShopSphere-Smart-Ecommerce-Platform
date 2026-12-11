// Admin-only calls (/api/admin). The server checks the admin role on every request.
import type { SellerInfo, SellerStatus } from '../types/account.ts';
import type { DashboardRange, DashboardStats } from '../types/dashboard.ts';
import type { Paged, SellerApplication, SellerCounts } from '../types/seller.ts';
import { request } from './client.js';

export const adminApi = {
  /** Every dashboard number for one date range, computed on the server from real orders and users. */
  dashboardStats: (range: DashboardRange): Promise<DashboardStats> =>
    request(`/admin/dashboard/stats?range=${encodeURIComponent(range)}`),

  /** Seller accounts in one review state, with how many are in each state. */
  sellers: (params: { status: SellerStatus; search?: string; page?: number }): Promise<
    Paged & { sellers: SellerApplication[]; counts: SellerCounts }
  > => {
    const q = new URLSearchParams({ status: params.status, page: String(params.page ?? 1) });
    if (params.search) q.set('search', params.search);
    return request(`/admin/sellers?${q}`);
  },

  /** Approve a shop (its products go on sale) or reject it with a reason the seller sees. */
  reviewSeller: (id: string, status: 'approved' | 'rejected', reason = ''): Promise<{ seller: SellerInfo; message: string }> =>
    request(`/admin/sellers/${encodeURIComponent(id)}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status, reason }),
    }),
};
