import type {
  AnalyticsOrderGroup,
  BestSellersResponse,
  BusyHoursResponse,
  CancellationAnalyticsResponse,
  ProductTrendsResponse,
  PromotionAnalyticsResponse,
  ReturnAnalyticsResponse,
  TopSellersResponse,
  CategoryAnalyticsResponse,
  CustomerGrowthResponse,
  LocationAnalyticsResponse,
  AnalyticsOverviewResponse,
  FinancialBreakdownResponse,
  FulfillmentStatus,
  OrderDistributionResponse,
  RecentOrdersResponse,
  SalesTrendResponse,
  TopProductsResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { busyHoursOf, categoriesOf, customerGrowthOf, locationsOf } from '../services/advancedAnalytics.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { cancellationsOf, productRankingOf, productTrendsOf, promotionsOf, returnsOf } from '../services/performanceAnalytics.ts';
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
import {
  analyticsExportRequest,
  analyticsRequest,
  BEST_SELLER_SORTS,
  bestSellersRequest,
  cancellationAnalyticsRequest,
  CATEGORY_SORTS,
  productTrendsRequest,
  promotionAnalyticsRequest,
  returnAnalyticsRequest,
  TOP_SELLER_SORTS,
  topSellersRequest,
  categoryAnalyticsRequest,
  LOCATION_SORTS,
  locationAnalyticsRequest,
  topProductsRequest,
} from '../validators/sellerAnalyticsValidator.ts';
import { busyHoursCsv, categoriesCsv, customersCsv, locationsCsv } from '../views/analytics/exports.ts';
import { cancellationsCsv, productsCsv, promotionsCsv, returnsCsv } from '../views/analytics/performanceExports.ts';

// Seller Store Analytics (docs/SELLER_ANALYTICS.md). The seller is always the signed-in account (sellerRoutes:
// authMiddleware + authorize('seller')): there is no way to ask for another shop's numbers.

const me = (req: Request) => objectId((req as Request & { user: { id: string } }).user.id);
const windowOf = (req: Request) => {
  const { range, from, to } = validated(req, analyticsRequest).query;
  return analyticsWindow(range, { from, to });
};

const strip = <T extends { withoutRate: number }>({ withoutRate: _, ...money }: T) => money;

// GET /api/v1/seller/analytics/overview?range=&from=&to=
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

// GET /api/v1/seller/analytics/sales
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

// GET /api/v1/seller/analytics/orders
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

// GET /api/v1/seller/analytics/financial-breakdown
export const getAnalyticsFinancials = async (req: Request, res: Reply<FinancialBreakdownResponse>) => {
  const w = windowOf(req);
  const { current, previous } = await moneyOf(me(req), w);
  res.json({ success: true, analytics: { period: periodOf(w), current: strip(current), previous: strip(previous) } });
};

// GET /api/v1/seller/analytics/top-products?sort=revenue|units|orders
export const getAnalyticsTopProducts = async (req: Request, res: Reply<TopProductsResponse>) => {
  const { range, from, to, sort } = validated(req, topProductsRequest).query;
  const w = analyticsWindow(range, { from, to });
  res.json({ success: true, analytics: { period: periodOf(w), sort, products: await topProductsOf(me(req), w, sort) } });
};

// GET /api/v1/seller/analytics/recent-orders
export const getAnalyticsRecentOrders = async (req: Request, res: Reply<RecentOrdersResponse>) => {
  const w = windowOf(req);
  res.json({ success: true, analytics: { period: periodOf(w), orders: await recentOrdersOf(me(req), w) } });
};

// ---------- Advanced analytics (/seller/analytics/advanced) ----------

// GET /api/v1/seller/analytics/categories?sort=&level=
export const getAnalyticsCategories = async (req: Request, res: Reply<CategoryAnalyticsResponse>) => {
  const { range, from, to, sort, level } = validated(req, categoryAnalyticsRequest).query;
  const w = analyticsWindow(range, { from, to });
  res.json({ success: true, analytics: { period: periodOf(w), sort, level, ...(await categoriesOf(me(req), w, sort, level)) } });
};

// GET /api/v1/seller/analytics/busy-hours
export const getAnalyticsBusyHours = async (req: Request, res: Reply<BusyHoursResponse>) => {
  const w = windowOf(req);
  res.json({ success: true, analytics: { period: periodOf(w), ...(await busyHoursOf(me(req), w)) } });
};

// GET /api/v1/seller/analytics/locations?groupBy=&sort=&division=&district=&city=&page=&limit=
export const getAnalyticsLocations = async (req: Request, res: Reply<LocationAnalyticsResponse>) => {
  const { range, from, to, ...q } = validated(req, locationAnalyticsRequest).query;
  const w = analyticsWindow(range, { from, to });
  res.json({ success: true, analytics: { period: periodOf(w), ...(await locationsOf(me(req), w, q)) } });
};

// GET /api/v1/seller/analytics/customer-growth
export const getAnalyticsCustomerGrowth = async (req: Request, res: Reply<CustomerGrowthResponse>) => {
  const w = windowOf(req);
  res.json({ success: true, analytics: { period: periodOf(w), ...(await customerGrowthOf(me(req), w)) } });
};

// ---------- Performance analytics (docs/SELLER_PERFORMANCE_ANALYTICS.md) ----------

// GET /api/v1/seller/analytics/best-sellers?range=&sort=units|revenue|orders|growth&category=&page=&limit=
export const getBestSellers = async (req: Request, res: Reply<BestSellersResponse>) => {
  const { range, from, to, ...q } = validated(req, bestSellersRequest).query;
  res.json({ success: true, analytics: await productRankingOf(me(req), analyticsWindow(range, { from, to }), 'best', q) });
};

// GET /api/v1/seller/analytics/top-sellers?range=&sort=revenue|units|orders|return_rate|growth&category=&page=&limit=
export const getTopSellers = async (req: Request, res: Reply<TopSellersResponse>) => {
  const { range, from, to, ...q } = validated(req, topSellersRequest).query;
  res.json({ success: true, analytics: await productRankingOf(me(req), analyticsWindow(range, { from, to }), 'top', q) });
};

// GET /api/v1/seller/analytics/product-trends?range=&products=id,id (up to 5 of the shop's own products)
export const getProductTrends = async (req: Request, res: Reply<ProductTrendsResponse>) => {
  const { range, from, to, products } = validated(req, productTrendsRequest).query;
  res.json({ success: true, analytics: await productTrendsOf(me(req), analyticsWindow(range, { from, to }), products) });
};

// GET /api/v1/seller/analytics/cancellations?range=&by=&product=&category=
export const getCancellationAnalytics = async (req: Request, res: Reply<CancellationAnalyticsResponse>) => {
  const { range, from, to, ...filters } = validated(req, cancellationAnalyticsRequest).query;
  res.json({ success: true, analytics: await cancellationsOf(me(req), analyticsWindow(range, { from, to }), filters) });
};

// GET /api/v1/seller/analytics/returns?range=&status=&product=&category=
export const getReturnAnalytics = async (req: Request, res: Reply<ReturnAnalyticsResponse>) => {
  const { range, from, to, ...filters } = validated(req, returnAnalyticsRequest).query;
  res.json({ success: true, analytics: await returnsOf(me(req), analyticsWindow(range, { from, to }), filters) });
};

// GET /api/v1/seller/analytics/promotions?range=&type=all|coupon|campaign
export const getPromotionAnalytics = async (req: Request, res: Reply<PromotionAnalyticsResponse>) => {
  const { range, from, to, type } = validated(req, promotionAnalyticsRequest).query;
  res.json({ success: true, analytics: await promotionsOf(me(req), analyticsWindow(range, { from, to }), type) });
};

const pick = <T extends string>(value: string | undefined, options: readonly T[], fallback: T) => (options.includes(value as T) ? (value as T) : fallback);

// GET /api/v1/seller/analytics/export?section=categories|busy-hours|locations|customers (CSV)
export const exportAnalytics = async (req: Request, res: Response) => {
  const { range, from, to, section, sort, level, groupBy, division, district, city, product, category, by, status, type } = validated(req, analyticsExportRequest).query;
  const w = analyticsWindow(range, { from, to });
  const seller = me(req);
  let csv: string;
  if (section === 'categories') csv = categoriesCsv(await categoriesOf(seller, w, pick(sort, CATEGORY_SORTS, 'revenue'), level));
  else if (section === 'busy-hours') csv = busyHoursCsv(await busyHoursOf(seller, w));
  else if (section === 'locations')
    csv = locationsCsv(await locationsOf(seller, w, { groupBy, sort: pick(sort, LOCATION_SORTS, 'orders'), division, district, city, page: 1, limit: 100_000 }));
  else if (section === 'customers') csv = customersCsv(await customerGrowthOf(seller, w));
  else if (section === 'best-sellers') csv = productsCsv(await productRankingOf(seller, w, 'best', { sort: pick(sort, BEST_SELLER_SORTS, 'units'), category, page: 1, limit: 100_000 }));
  else if (section === 'top-sellers') csv = productsCsv(await productRankingOf(seller, w, 'top', { sort: pick(sort, TOP_SELLER_SORTS, 'revenue'), category, page: 1, limit: 100_000 }));
  else if (section === 'cancellations') csv = cancellationsCsv(await cancellationsOf(seller, w, { by, product, category }));
  else if (section === 'returns') csv = returnsCsv(await returnsOf(seller, w, { status, product, category }));
  else csv = promotionsCsv(await promotionsOf(seller, w, type));
  const p = periodOf(w);
  const data = Buffer.from(csv, 'utf8');
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Length': String(data.length),
    'Content-Disposition': `attachment; filename="shopsphere-${section}-${p.firstDay}-to-${p.lastDay}.csv"`,
    'Cache-Control': 'no-store, private',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(data);
};
