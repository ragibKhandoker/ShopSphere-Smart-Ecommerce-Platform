import type { BucketUnit, DashboardRange, DashboardStatsResponse, OrderStatus, PaymentMethod, PaymentStatus } from '@shopsphere/shared';
import type { Request } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import Order, { ORDER_STATUSES } from '../models/Order.ts';
import User from '../models/User.js';
import type { Reply } from '../utils/apiResponse.ts';
import { dashboardStatsRequest } from '../validators/dashboardValidator.ts';

// Admin dashboard: every number is computed here, from real orders and users, with
// MongoDB aggregation. Nothing is estimated or filled in on the frontend.
//
// Rules:
// - Sales = sum of `total` of PAID orders, less what has to be given back for cancelled items, counted on the day they were paid
//   (Cash on Delivery: the day it was delivered). Unpaid, cancelled and refunded orders never count.
// - Customers = users with role "customer" (admins are left out).
// - Days, weeks and months follow Bangladesh time (Asia/Dhaka, UTC+6, no daylight saving).

const TZ = 'Asia/Dhaka';
const TZ_OFFSET_MS = 6 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT_ORDERS = 8;

interface Bucket {
  start: Date;
  end: Date;
}

interface Window {
  start: Date;
  end: Date;
  prevStart: Date;
  prevEnd: Date;
  unit: BucketUnit;
  stepMs: number; // day and week buckets only
  buckets: Bucket[];
}

// Bangladesh calendar helpers.
const dhakaParts = (d: Date) => {
  const shifted = new Date(d.getTime() + TZ_OFFSET_MS);
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() };
};
const dhakaDate = (year: number, month: number, day = 1) => new Date(Date.UTC(year, month, day) - TZ_OFFSET_MS);
const dhakaMidnight = (d: Date) =>
  new Date(Math.floor((d.getTime() + TZ_OFFSET_MS) / DAY_MS) * DAY_MS - TZ_OFFSET_MS);

const RANGE_DAYS: Record<Exclude<DashboardRange, 'year'>, number> = { '7d': 7, '30d': 30, '90d': 90 };

// The selected period (ends now) and the period it is compared with.
const buildWindow = (range: DashboardRange, now: Date): Window => {
  if (range === 'year') {
    const { year, month } = dhakaParts(now);
    const start = dhakaDate(year, 0, 1);
    const prevStart = dhakaDate(year - 1, 0, 1);
    // Same part of last year: 1 Jan → the same point in time last year.
    const prevEnd = new Date(prevStart.getTime() + (now.getTime() - start.getTime()));
    const buckets = Array.from({ length: month + 1 }, (_, m) => ({
      start: dhakaDate(year, m, 1),
      end: m === month ? now : dhakaDate(year, m + 1, 1),
    }));
    return { start, end: now, prevStart, prevEnd, unit: 'month', stepMs: 0, buckets };
  }

  const days = RANGE_DAYS[range];
  const start = new Date(dhakaMidnight(now).getTime() - (days - 1) * DAY_MS);
  const prevStart = new Date(start.getTime() - days * DAY_MS);
  // 90 days are shown as weeks so the chart stays readable; the last week may be shorter.
  const unit: BucketUnit = range === '90d' ? 'week' : 'day';
  const stepMs = unit === 'week' ? 7 * DAY_MS : DAY_MS;
  const buckets: Bucket[] = [];
  for (let t = start.getTime(); t <= now.getTime(); t += stepMs) {
    buckets.push({ start: new Date(t), end: new Date(Math.min(t + stepMs, now.getTime())) });
  }
  return { start, end: now, prevStart, prevEnd: start, unit, stepMs, buckets };
};

// Which chart bucket a date falls in (0, 1, 2 …).
const bucketIndex = (w: Window, date: string) =>
  w.unit === 'month'
    ? { $subtract: [{ $month: { date, timezone: TZ } }, 1] }
    : { $floor: { $divide: [{ $subtract: [date, w.start] }, w.stepMs] } };

// 'cur' = selected period, 'prev' = the period it is compared with.
const periodOf = (w: Window, date: string) => ({
  $switch: {
    branches: [
      { case: { $gte: [date, w.start] }, then: 'cur' },
      { case: { $and: [{ $gte: [date, w.prevStart] }, { $lt: [date, w.prevEnd] }] }, then: 'prev' },
    ],
    default: 'none',
  },
});

// When the order was delivered (from its status history).
const deliveredAtExpr = {
  $first: {
    $map: {
      input: { $filter: { input: '$statusHistory', cond: { $eq: ['$$this.status', 'delivered'] } } },
      in: '$$this.at',
    },
  },
};

const round2 = (n: number) => Math.round(n * 100) / 100;

// % change vs the previous period. null = no previous data to compare with.
const percentChange = (current: number, previous: number) => {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
};

interface PeriodRow {
  _id: 'cur' | 'prev' | 'none';
  count: number;
  revenue?: number;
}
interface BucketRow {
  _id: number;
  count: number;
  revenue?: number;
}
interface OrderFacets {
  created: PeriodRow[];
  statuses: { _id: OrderStatus; count: number }[];
  delivered: PeriodRow[];
  sales: PeriodRow[];
  salesSeries: BucketRow[];
}
interface UserFacets {
  total: { n: number }[];
  signups: { cur: number; prev: number; month: number; year: number }[];
  series: BucketRow[];
}
interface RecentOrderRow {
  _id: unknown;
  orderNumber: string;
  user?: { name?: string } | null;
  items: { quantity: number; cancelledQuantity?: number }[];
  total: number;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  paymentMethod: PaymentMethod;
  createdAt: Date;
}

const pick = (rows: PeriodRow[], period: 'cur' | 'prev') => rows.find((r) => r._id === period);

const orderStats = async (w: Window) => {
  const [facets] = (await Order.aggregate([
    // Anything created, paid or moved along since the start of the comparison period (indexed).
    { $match: { 'statusHistory.at': { $gte: w.prevStart } } },
    {
      $project: {
        status: 1,
        total: { $subtract: ['$total', { $ifNull: ['$refundAmount', 0] }] },
        createdAt: 1,
        deliveredAt: deliveredAtExpr,
        paidOn: {
          $cond: [{ $and: [{ $eq: ['$paymentStatus', 'paid'] }, { $or: [{ $gt: ['$total', { $ifNull: ['$refundAmount', 0] }] }, { $eq: ['$total', 0] }] }] }, { $ifNull: ['$paidAt', { $ifNull: [deliveredAtExpr, '$createdAt'] }] }, null],
        },
      },
    },
    {
      $facet: {
        created: [
          { $match: { createdAt: { $gte: w.prevStart } } },
          { $group: { _id: periodOf(w, '$createdAt'), count: { $sum: 1 } } },
        ],
        statuses: [
          { $match: { createdAt: { $gte: w.start } } },
          { $group: { _id: '$status', count: { $sum: 1 } } },
        ],
        delivered: [
          { $match: { deliveredAt: { $gte: w.prevStart } } },
          { $group: { _id: periodOf(w, '$deliveredAt'), count: { $sum: 1 } } },
        ],
        sales: [
          { $match: { paidOn: { $gte: w.prevStart } } },
          { $group: { _id: periodOf(w, '$paidOn'), revenue: { $sum: '$total' }, count: { $sum: 1 } } },
        ],
        salesSeries: [
          { $match: { paidOn: { $gte: w.start } } },
          { $group: { _id: bucketIndex(w, '$paidOn'), revenue: { $sum: '$total' }, count: { $sum: 1 } } },
        ],
      },
    },
  ])) as OrderFacets[];
  return facets;
};

const customerStats = async (w: Window, now: Date) => {
  const { year, month } = dhakaParts(now);
  const monthStart = dhakaDate(year, month, 1);
  const yearStart = dhakaDate(year, 0, 1);
  const earliest = new Date(Math.min(w.prevStart.getTime(), yearStart.getTime(), monthStart.getTime()));
  const inRange = (from: Date, to?: Date) => ({
    $cond: [{ $and: [{ $gte: ['$createdAt', from] }, ...(to ? [{ $lt: ['$createdAt', to] }] : [])] }, 1, 0],
  });

  const [facets] = (await User.aggregate([
    { $match: { role: 'customer', deletedAt: null } },
    {
      $facet: {
        total: [{ $count: 'n' }],
        signups: [
          { $match: { createdAt: { $gte: earliest } } },
          {
            $group: {
              _id: null,
              cur: { $sum: inRange(w.start) },
              prev: { $sum: inRange(w.prevStart, w.prevEnd) },
              month: { $sum: inRange(monthStart) },
              year: { $sum: inRange(yearStart) },
            },
          },
        ],
        series: [
          { $match: { createdAt: { $gte: w.start } } },
          { $group: { _id: bucketIndex(w, '$createdAt'), count: { $sum: 1 } } },
        ],
      },
    },
  ])) as UserFacets[];
  return facets;
};

// Latest orders across the store. Only what the table needs: the customer's name, no email/phone/address.
const recentOrders = async () => {
  const rows = (await Order.find()
    .sort({ createdAt: -1 })
    .limit(RECENT_ORDERS)
    .select('orderNumber user items.quantity items.cancelledQuantity total status paymentStatus paymentMethod createdAt')
    .populate('user', 'name')
    .lean()) as unknown as RecentOrderRow[];

  return rows.map((o) => ({
    id: String(o._id),
    orderNumber: o.orderNumber,
    customerName: o.user?.name ?? 'Deleted account',
    // Of an order that is cancelled altogether: what was ordered.
    itemCount: o.items.reduce((sum, i) => sum + i.quantity - (o.status === 'cancelled' ? 0 : (i.cancelledQuantity ?? 0)), 0),
    total: o.total,
    status: o.status,
    paymentStatus: o.paymentStatus,
    paymentMethod: o.paymentMethod,
    createdAt: o.createdAt,
  }));
};

// GET /api/v1/admin/dashboard/stats?range=7d|30d|90d|year   (admin only)
export const getDashboardStats = async (req: Request, res: Reply<DashboardStatsResponse>) => {
  const { range } = validated(req, dashboardStatsRequest).query;

  const now = new Date();
  const w = buildWindow(range, now);

  const [orders, customers, latest, pendingOrders, pendingSellers] = await Promise.all([
    orderStats(w),
    customerStats(w, now),
    recentOrders(),
    // Waiting to be completed right now (not tied to the date range).
    Order.countDocuments({ status: { $in: ['placed', 'shipped'] } }),
    // Seller applications waiting for a decision.
    User.countDocuments({ role: 'seller', 'seller.status': 'pending' }),
  ]);

  const salesCur = pick(orders.sales, 'cur');
  const salesPrev = pick(orders.sales, 'prev');
  const revenue = round2(salesCur?.revenue ?? 0);
  const prevRevenue = round2(salesPrev?.revenue ?? 0);

  const ordersCur = pick(orders.created, 'cur')?.count ?? 0;
  const ordersPrev = pick(orders.created, 'prev')?.count ?? 0;
  const deliveredCur = pick(orders.delivered, 'cur')?.count ?? 0;
  const deliveredPrev = pick(orders.delivered, 'prev')?.count ?? 0;

  const signups = customers.signups[0] ?? { cur: 0, prev: 0, month: 0, year: 0 };
  const totalCustomers = customers.total[0]?.n ?? 0;

  const byStatus = Object.fromEntries(ORDER_STATUSES.map((s) => [s, 0])) as Record<OrderStatus, number>;
  for (const row of orders.statuses) byStatus[row._id] = row.count;

  // Every bucket is returned, with zeros where nothing happened, so charts never skip days.
  const salesByBucket = new Map(orders.salesSeries.map((r) => [r._id, r]));
  const signupsByBucket = new Map(customers.series.map((r) => [r._id, r.count]));

  res.json({
    success: true,
    range,
    timezone: TZ,
    generatedAt: now,
    period: { start: w.start, end: w.end, previousStart: w.prevStart, previousEnd: w.prevEnd, unit: w.unit },
    summary: {
      totalSales: { value: revenue, previous: prevRevenue, change: percentChange(revenue, prevRevenue) },
      totalOrders: { value: ordersCur, previous: ordersPrev, change: percentChange(ordersCur, ordersPrev), pending: pendingOrders },
      totalCustomers: {
        value: totalCustomers,
        newInRange: signups.cur,
        previousNew: signups.prev,
        change: percentChange(signups.cur, signups.prev),
      },
      deliveredOrders: { value: deliveredCur, previous: deliveredPrev, change: percentChange(deliveredCur, deliveredPrev) },
    },
    sales: {
      unit: w.unit,
      total: revenue,
      paidOrders: salesCur?.count ?? 0,
      points: w.buckets.map((b, i) => ({
        start: b.start,
        end: b.end,
        revenue: round2(salesByBucket.get(i)?.revenue ?? 0),
        orders: salesByBucket.get(i)?.count ?? 0,
      })),
    },
    orders: { total: ordersCur, byStatus },
    customers: {
      total: totalCustomers,
      newThisMonth: signups.month,
      newThisYear: signups.year,
      newInRange: signups.cur,
      points: w.buckets.map((b, i) => ({ start: b.start, end: b.end, count: signupsByBucket.get(i) ?? 0 })),
    },
    recentOrders: latest,
    pendingSellers,
  });
};
