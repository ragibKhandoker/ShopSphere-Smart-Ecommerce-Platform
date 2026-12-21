import type {
  AnalyticsOrderGroup,
  AnalyticsOverviewResponse,
  FinancialBreakdownResponse,
  FulfillmentStatus,
  OrderDistributionResponse,
  RecentOrdersResponse,
  SalesTrendResponse,
  TopProductsResponse,
} from '@shopsphere/shared';
import type { Request } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { sellerCommission } from '../services/commission.ts';
import {
  analyticsWindow,
  changeOf,
  moneyOf,
  objectId,
  ORDER_GROUPS,
  orderFiguresOf,
  orderStatusesOf,
  periodOf,
  recentOrdersOf,
  salesTrendOf,
  topProductsOf,
} from '../services/sellerAnalytics.ts';
import type { Reply } from '../utils/apiResponse.ts';
import { analyticsRequest, topProductsRequest } from '../validators/sellerAnalyticsValidator.ts';

// Seller Store Analytics (docs/SELLER_ANALYTICS.md). The seller is always the signed-in account (sellerRoutes:
// authMiddleware + authorize('seller')): there is no way to ask for another shop's numbers.

const me = (req: Request) => objectId((req as Request & { user: { id: string } }).user.id);
const windowOf = (req: Request) => {
  const { range, from, to } = validated(req, analyticsRequest).query;
  return analyticsWindow(range, { from, to });
};

const strip = <T extends { withoutRate: number }>({ withoutRate: _, ...money }: T) => money;

// GET /api/seller/analytics/overview?range=&from=&to=
export const getAnalyticsOverview = async (req: Request, res: Reply<AnalyticsOverviewResponse>) => {
  const seller = me(req);
  const w = windowOf(req);
  const [money, statuses, commission] = await Promise.all([moneyOf(seller, w), orderStatusesOf(seller, w), sellerCommission(seller)]);
  const orders = { current: orderFiguresOf(statuses, 'cur'), previous: orderFiguresOf(statuses, 'prev') };
  const [cur, prev] = [money.current, money.previous];
  res.json({
    success: true,
    analytics: {
      period: periodOf(w),
      money: { current: strip(cur), previous: strip(prev) },
      orders,
      changes: {
        sales: changeOf(cur.sellerRevenue, prev.sellerRevenue),
        orders: changeOf(orders.current.total, orders.previous.total),
        averageOrderValue: changeOf(cur.averageOrderValue, prev.averageOrderValue),
        platformFees: changeOf(cur.platformFees, prev.platformFees),
        netEarnings: changeOf(cur.netEarnings, prev.netEarnings),
      },
      commission: { currentRate: commission.rate, source: commission.source, ordersWithoutRate: cur.withoutRate },
    },
  });
};

// GET /api/seller/analytics/sales
export const getAnalyticsSales = async (req: Request, res: Reply<SalesTrendResponse>) => {
  const w = windowOf(req);
  const points = await salesTrendOf(me(req), w);
  res.json({
    success: true,
    analytics: {
      period: periodOf(w),
      unit: w.unit,
      points,
      total: Math.round(points.reduce((s, p) => s + p.revenue, 0) * 100) / 100,
      orders: points.reduce((s, p) => s + p.orders, 0),
    },
  });
};

const GROUPS: AnalyticsOrderGroup[] = ['pending', 'processing', 'shipping', 'delivery_failed', 'delivered', 'cancelled', 'returned'];

// GET /api/seller/analytics/orders
export const getAnalyticsOrders = async (req: Request, res: Reply<OrderDistributionResponse>) => {
  const w = windowOf(req);
  const rows = (await orderStatusesOf(me(req), w)).filter((r) => r._id.period === 'cur');
  const byGroup = Object.fromEntries(GROUPS.map((g) => [g, 0])) as Record<AnalyticsOrderGroup, number>;
  const byStatus: Partial<Record<FulfillmentStatus, number>> = {};
  for (const r of rows) {
    byGroup[ORDER_GROUPS[r._id.status]] += r.orders;
    byStatus[r._id.status] = (byStatus[r._id.status] ?? 0) + r.orders;
  }
  res.json({
    success: true,
    analytics: {
      period: periodOf(w),
      total: rows.reduce((s, r) => s + r.orders, 0),
      byGroup,
      byStatus,
      refunded: rows.reduce((s, r) => s + r.refunded, 0),
    },
  });
};

// GET /api/seller/analytics/financial-breakdown
export const getAnalyticsFinancials = async (req: Request, res: Reply<FinancialBreakdownResponse>) => {
  const w = windowOf(req);
  const { current, previous } = await moneyOf(me(req), w);
  res.json({ success: true, analytics: { period: periodOf(w), current: strip(current), previous: strip(previous) } });
};

// GET /api/seller/analytics/top-products?sort=revenue|units|orders
export const getAnalyticsTopProducts = async (req: Request, res: Reply<TopProductsResponse>) => {
  const { range, from, to, sort } = validated(req, topProductsRequest).query;
  const w = analyticsWindow(range, { from, to });
  res.json({ success: true, analytics: { period: periodOf(w), sort, products: await topProductsOf(me(req), w, sort) } });
};

// GET /api/seller/analytics/recent-orders
export const getAnalyticsRecentOrders = async (req: Request, res: Reply<RecentOrdersResponse>) => {
  const w = windowOf(req);
  res.json({ success: true, analytics: { period: periodOf(w), orders: await recentOrdersOf(me(req), w) } });
};
