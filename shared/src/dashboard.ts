// GET /api/v1/admin/dashboard/stats
import type { ApiOk, IsoDate } from './common.ts';
import type { OrderStatus, PaymentMethod, PaymentStatus } from './order.ts';

export type DashboardRange = '7d' | '30d' | '90d' | 'year';
export type BucketUnit = 'day' | 'week' | 'month';

/** % change vs the previous period; null when the previous period had nothing to compare with. */
export type Change = number | null;

export interface SalesPoint {
  start: IsoDate;
  end: IsoDate;
  revenue: number;
  orders: number;
}

export interface SignupPoint {
  start: IsoDate;
  end: IsoDate;
  count: number;
}

export interface RecentOrder {
  id: string;
  orderNumber: string;
  customerName: string;
  itemCount: number;
  total: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
  createdAt: IsoDate;
}

export interface DashboardStats {
  range: DashboardRange;
  timezone: string;
  generatedAt: IsoDate;
  period: { start: IsoDate; end: IsoDate; previousStart: IsoDate; previousEnd: IsoDate; unit: BucketUnit };
  summary: {
    totalSales: { value: number; previous: number; change: Change };
    totalOrders: { value: number; previous: number; change: Change; pending: number };
    totalCustomers: { value: number; newInRange: number; previousNew: number; change: Change };
    deliveredOrders: { value: number; previous: number; change: Change };
  };
  sales: { unit: BucketUnit; total: number; paidOrders: number; points: SalesPoint[] };
  orders: { total: number; byStatus: Record<OrderStatus, number> };
  customers: {
    total: number;
    newThisMonth: number;
    newThisYear: number;
    newInRange: number;
    points: SignupPoint[];
  };
  recentOrders: RecentOrder[];
  /** Seller applications waiting for an admin decision. */
  pendingSellers: number;
}

export type DashboardStatsResponse = ApiOk<DashboardStats>;
