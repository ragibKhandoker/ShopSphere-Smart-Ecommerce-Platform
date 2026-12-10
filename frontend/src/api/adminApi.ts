// Admin-only calls (/api/admin). The server checks the admin role on every request.
import type { DashboardRange, DashboardStats } from '../types/dashboard.ts';
import { request } from './client.js';

export const adminApi = {
  /** Every dashboard number for one date range, computed on the server from real orders and users. */
  dashboardStats: (range: DashboardRange): Promise<DashboardStats> =>
    request(`/admin/dashboard/stats?range=${encodeURIComponent(range)}`),
};
