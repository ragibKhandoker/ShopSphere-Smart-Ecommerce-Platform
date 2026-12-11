// Shape of GET /api/admin/dashboard/stats (backend/src/controllers/dashboardController.ts).
import type { OrderStatus, PaymentMethod, PaymentStatus } from './order.ts';

export type DashboardRange = '7d' | '30d' | '90d' | 'year';
export type BucketUnit = 'day' | 'week' | 'month';

/** % change vs the previous period; null when the previous period had nothing to compare with. */
export type Change = number | null;

export interface SalesPoint {
  start: string;
  end: string;
  revenue: number;
  orders: number;
}

export interface SignupPoint {
  start: string;
  end: string;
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
  createdAt: string;
}

export interface DashboardStats {
  range: DashboardRange;
  timezone: string;
  generatedAt: string;
  period: { start: string; end: string; previousStart: string; previousEnd: string; unit: BucketUnit };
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
