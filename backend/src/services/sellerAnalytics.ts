import type {
  AnalyticsOrderGroup,
  AnalyticsPeriod,
  AnalyticsRange,
  AnalyticsRecentOrder,
  BucketUnit,
  FulfillmentStatus,
  MoneyFigures,
  OrderFigures,
  PaymentStatus,
  SalesPoint,
  TopProduct,
  TopProductSort,
} from '@shopsphere/shared';
import mongoose from 'mongoose';
import Order, { unitsLeft } from '../models/Order.ts';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { DAY_MS, dayOf } from '../utils/days.ts';

// Seller Store Analytics (docs/SELLER_ANALYTICS.md). Every figure is counted here, with MongoDB aggregation, from
// the orders themselves: nothing is stored, estimated or sent by the page. A seller only ever sees their own part
// of an order: their lines, their share of the coupon, the refunds of their items, their part's commission.
//
// Money of one order part, for orders that were paid (Cash on Delivery: when delivered; or recorded by an admin),
// counted on the day they were paid:
//   gross sales      = value of the seller's lines (price × quantity) less what was cancelled BEFORE payment
//   discounts        = the part's share of the coupon (0 once the part is cancelled: it went back with the refund)
//   refunds          = value of the seller's items cancelled AFTER payment (a cancellation with a refund), and of
//                      their items that came back in completed returns (docs/RETURNS.md)
//   seller revenue   = gross − discounts − refunds        (= what the customer paid for these items and kept)
//   platform fee     = seller revenue × the part's recorded commission rate (no rate recorded: no fee)
//   net earnings     = seller revenue − platform fee − other deductions (none exist on ShopSphere)
// Shipping is the platform's and never a seller's sale. AOV = seller revenue / paid orders with revenue left.
// Orders (counts and statuses) go by the day they were placed.

type Id = mongoose.Types.ObjectId;

export const TZ = 'Asia/Dhaka';
const DHAKA_MS = 6 * 3_600_000;
export const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------- The period ----------

export interface Window {
  range: AnalyticsRange;
  start: Date;
  end: Date;
  prevStart: Date;
  prevEnd: Date;
  unit: BucketUnit;
  buckets: { start: Date; end: Date }[];
}

const midnight = (day: string) => new Date(Date.parse(`${day}T00:00:00Z`) - DHAKA_MS);
const addDays = (day: string, n: number) => dayOf(midnight(day).getTime() + n * DAY_MS);
/** Year and month (0–11) in Bangladesh. */
const ym = (t: number) => {
  const d = new Date(t + DHAKA_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() };
};
const monthStart = (y: number, m: number) => new Date(Date.UTC(y, m, 1) - DHAKA_MS);

/** Longest custom range, in days. */
export const MAX_CUSTOM_DAYS = 731;

/**
 * The selected period and the one it is compared with, of the same length right before it (a calendar month
 * with the month before, this year with the same part of last year). Bangladesh days; end is excluded.
 */
export const analyticsWindow = (range: AnalyticsRange, { from, to, since }: { from?: string; to?: string; since?: Date | null } = {}, now = new Date()): Window => {
  const today = dayOf(now.getTime());
  const nowMs = now.getTime();
  let start: Date;
  let end: Date;
  let prevStart: Date;
  let prevEnd: Date;
  const rolling = (days: number) => {
    start = midnight(addDays(today, -(days - 1)));
    end = now;
    prevStart = new Date(start.getTime() - days * DAY_MS);
    prevEnd = new Date(prevStart.getTime() + (end.getTime() - start.getTime()));
  };
  switch (range) {
    case 'today':
      rolling(1);
      break;
    case '7d':
      rolling(7);
      break;
    case '30d':
      rolling(30);
      break;
    case '90d':
      rolling(90);
      break;
    case 'yesterday':
      start = midnight(addDays(today, -1));
      end = midnight(today);
      prevStart = midnight(addDays(today, -2));
      prevEnd = start;
      break;
    case 'this_month': {
      const { y, m } = ym(nowMs);
      start = monthStart(y, m);
      end = now;
      prevStart = monthStart(y, m - 1);
      prevEnd = new Date(Math.min(prevStart.getTime() + (nowMs - start.getTime()), start.getTime()));
      break;
    }
    case 'last_month': {
      const { y, m } = ym(nowMs);
      start = monthStart(y, m - 1);
      end = monthStart(y, m);
      prevStart = monthStart(y, m - 2);
      prevEnd = start;
      break;
    }
    case 'this_year': {
      const { y } = ym(nowMs);
      start = monthStart(y, 0);
      end = now;
      prevStart = monthStart(y - 1, 0);
      prevEnd = new Date(prevStart.getTime() + (nowMs - start.getTime()));
      break;
    }
    case 'all':
      // All time (Product Discovery only): from the day of the first event still kept (`since`), with nothing to compare
      // against, so no change is ever claimed.
      start = midnight(dayOf(Math.min(since?.getTime() ?? nowMs, nowMs)));
      end = now;
      prevStart = start;
      prevEnd = start;
      break;
    default: {
      // custom: whole days, never past now.
      start = midnight(from ?? today);
      end = new Date(Math.min(midnight(addDays(to ?? today, 1)).getTime(), nowMs));
      const length = midnight(addDays(to ?? today, 1)).getTime() - start.getTime();
      prevStart = new Date(start.getTime() - length);
      prevEnd = new Date(prevStart.getTime() + (end.getTime() - start.getTime()));
    }
  }

  const spanDays = (end!.getTime() - start!.getTime()) / DAY_MS;
  const unit: BucketUnit = spanDays <= 31 ? 'day' : spanDays <= 92 ? 'week' : 'month';
  const buckets: Window['buckets'] = [];
  if (unit === 'month') {
    let { y, m } = ym(start!.getTime());
    for (let s = monthStart(y, m); s < end!; s = monthStart(y, m)) {
      m += 1;
      buckets.push({ start: new Date(Math.max(s.getTime(), start!.getTime())), end: new Date(Math.min(monthStart(y, m).getTime(), end!.getTime())) });
    }
  } else {
    const step = unit === 'week' ? 7 * DAY_MS : DAY_MS;
    for (let t = start!.getTime(); t < end!.getTime(); t += step) buckets.push({ start: new Date(t), end: new Date(Math.min(t + step, end!.getTime())) });
  }
  return { range, start: start!, end: end!, prevStart: prevStart!, prevEnd: prevEnd!, unit, buckets };
};

export const periodOf = (w: Window): BeforeJson<AnalyticsPeriod> => ({
  range: w.range,
  start: w.start,
  end: w.end,
  previousStart: w.prevStart,
  previousEnd: w.prevEnd,
  firstDay: dayOf(w.start.getTime()),
  lastDay: dayOf(w.end.getTime() - 1),
  previousFirstDay: dayOf(w.prevStart.getTime()),
  previousLastDay: dayOf(Math.max(w.prevStart.getTime(), w.prevEnd.getTime() - 1)),
  unit: w.unit,
  timezone: TZ,
});

// ---------- One order part's money, in an aggregation ----------

export const mine = (me: Id, input: string) => ({ $filter: { input, cond: { $eq: ['$$this.seller', me] } } });
const valueOf = (lines: unknown) => ({ $sum: { $map: { input: lines, in: { $multiply: ['$$this.price', '$$this.quantity'] } } } });

/** When the money came: paidAt, or for older paid orders without it, when they were placed. */
export const PAID_ON = { $ifNull: ['$paidAt', '$createdAt'] };

/** The seller's paid orders since the start of the comparison period. */
export const paidMatch = (me: Id, w: Window) => ({
  'items.seller': me,
  paymentStatus: { $in: ['paid', 'refunded'] satisfies PaymentStatus[] },
  $or: [{ paidAt: { $gte: w.prevStart, $lt: w.end } }, { paidAt: null, createdAt: { $gte: w.prevStart, $lt: w.end } }],
});

/** Adds part, gross, discount, refunds, revenue, fee, hasRate; `extra` keeps more fields of the order. */
export const moneyStages = (me: Id, extra: Record<string, unknown> = {}) => [
  {
    $project: {
      ...extra,
      orderNumber: 1,
      paidOn: PAID_ON,
      lines: mine(me, '$items'),
      part: { $first: mine(me, '$fulfillments') },
      // Each cancellation and completed return: the value of the seller's items in it, and whether the money had
      // to go back. A completed return always has its refund (Cash on Delivery: the money changed hands at the door).
      mineCancelled: {
        $concatArrays: [
          {
            $map: {
              input: { $ifNull: ['$cancellations', []] },
              as: 'c',
              in: { refund: { $gt: ['$$c.refund', null] }, value: valueOf(mine(me, '$$c.items')) },
            },
          },
          {
            $map: {
              input: { $filter: { input: { $ifNull: ['$returns', []] }, as: 'r', cond: { $eq: ['$$r.status', 'completed'] } } },
              as: 'r',
              in: { refund: true, value: valueOf(mine(me, '$$r.items')) },
            },
          },
        ],
      },
    },
  },
  {
    $addFields: {
      ordered: valueOf('$lines'),
      before: { $sum: { $map: { input: '$mineCancelled', in: { $cond: ['$$this.refund', 0, '$$this.value'] } } } },
      refunded: { $sum: { $map: { input: '$mineCancelled', in: { $cond: ['$$this.refund', '$$this.value', 0] } } } },
      undone: { $in: ['$part.status', ['cancelled', 'returned']] },
    },
  },
  {
    $addFields: {
      gross: { $max: [0, { $subtract: ['$ordered', '$before'] }] },
      discount: { $cond: ['$undone', 0, { $ifNull: ['$part.discount', 0] }] },
      // A part sent back without a recorded return (from before returns were kept) has given everything back.
      refunds: { $cond: [{ $and: [{ $eq: ['$part.status', 'returned'] }, { $eq: ['$refunded', 0] }] }, { $max: [0, { $subtract: ['$ordered', '$before'] }] }, '$refunded'] },
      rate: { $ifNull: ['$part.commissionRate', 0] },
      hasRate: { $isNumber: '$part.commissionRate' },
    },
  },
  { $addFields: { revenue: { $round: [{ $max: [0, { $subtract: [{ $subtract: ['$gross', '$discount'] }, '$refunds'] }] }, 2] } } },
  { $addFields: { fee: { $round: [{ $divide: [{ $multiply: ['$revenue', '$rate'] }, 100] }, 2] } } },
];

interface MoneyRow {
  _id: 'cur' | 'prev';
  gross: number;
  discounts: number;
  refunds: number;
  revenue: number;
  fees: number;
  eligible: number;
  refundedOrders: number;
  withoutRate: number;
}

export const periodSwitch = (w: Window, date: unknown) => ({
  $switch: {
    branches: [
      { case: { $and: [{ $gte: [date, w.start] }, { $lt: [date, w.end] }] }, then: 'cur' },
      { case: { $and: [{ $gte: [date, w.prevStart] }, { $lt: [date, w.prevEnd] }] }, then: 'prev' },
    ],
    default: 'none',
  },
});

export const EMPTY_MONEY: MoneyFigures = {
  grossSales: 0,
  discounts: 0,
  refunds: 0,
  sellerRevenue: 0,
  platformFees: 0,
  otherDeductions: 0,
  netEarnings: 0,
  eligibleOrders: 0,
  averageOrderValue: 0,
  effectiveFeeRate: null,
  refundedOrders: 0,
};

const figuresOf = (row?: MoneyRow): MoneyFigures & { withoutRate: number } => {
  if (!row) return { ...EMPTY_MONEY, withoutRate: 0 };
  const sellerRevenue = round2(row.revenue);
  const platformFees = round2(row.fees);
  return {
    grossSales: round2(row.gross),
    discounts: round2(row.discounts),
    refunds: round2(row.refunds),
    sellerRevenue,
    platformFees,
    otherDeductions: 0,
    netEarnings: round2(sellerRevenue - platformFees),
    eligibleOrders: row.eligible,
    averageOrderValue: row.eligible ? round2(sellerRevenue / row.eligible) : 0,
    effectiveFeeRate: sellerRevenue > 0 ? Math.round((platformFees / sellerRevenue) * 10_000) / 100 : null,
    refundedOrders: row.refundedOrders,
    withoutRate: row.withoutRate,
  };
};

/** The money of the period and of the one before. */
export const moneyOf = async (me: Id, w: Window) => {
  const rows = await Order.aggregate<MoneyRow>([
    { $match: paidMatch(me, w) },
    ...moneyStages(me),
    { $addFields: { period: periodSwitch(w, '$paidOn') } },
    { $match: { period: { $ne: 'none' } } },
    {
      $group: {
        _id: '$period',
        gross: { $sum: '$gross' },
        discounts: { $sum: '$discount' },
        refunds: { $sum: '$refunds' },
        revenue: { $sum: '$revenue' },
        fees: { $sum: '$fee' },
        eligible: { $sum: { $cond: [{ $gt: ['$revenue', 0] }, 1, 0] } },
        refundedOrders: { $sum: { $cond: [{ $gt: ['$refunds', 0] }, 1, 0] } },
        withoutRate: { $sum: { $cond: [{ $and: [{ $gt: ['$revenue', 0] }, { $not: ['$hasRate'] }] }, 1, 0] } },
      },
    },
  ]);
  return { current: figuresOf(rows.find((r) => r._id === 'cur')), previous: figuresOf(rows.find((r) => r._id === 'prev')) };
};

/** Which of the period's buckets (w.buckets) a date falls in, as an aggregation expression. */
export const bucketIndex = (w: Window, date: unknown) =>
  w.unit === 'month'
    ? {
        $subtract: [
          { $add: [{ $multiply: [{ $year: { date, timezone: TZ } }, 12] }, { $month: { date, timezone: TZ } }] },
          (() => {
            const { y, m } = ym(w.start.getTime());
            return y * 12 + m + 1;
          })(),
        ],
      }
    : { $floor: { $divide: [{ $subtract: [date, w.start] }, w.unit === 'week' ? 7 * DAY_MS : DAY_MS] } };

/** Seller revenue and paid orders per day, week or month of the period. */
export const salesTrendOf = async (me: Id, w: Window): Promise<BeforeJson<SalesPoint>[]> => {
  const index = bucketIndex(w, '$paidOn');
  const rows = await Order.aggregate<{ _id: number; revenue: number; orders: number }>([
    { $match: { ...paidMatch(me, w), $or: [{ paidAt: { $gte: w.start, $lt: w.end } }, { paidAt: null, createdAt: { $gte: w.start, $lt: w.end } }] } },
    ...moneyStages(me),
    { $match: { paidOn: { $gte: w.start, $lt: w.end } } },
    { $group: { _id: index, revenue: { $sum: '$revenue' }, orders: { $sum: { $cond: [{ $gt: ['$revenue', 0] }, 1, 0] } } } },
  ]);
  const by = new Map(rows.map((r) => [r._id, r]));
  return w.buckets.map((b, i) => ({ start: b.start, end: b.end, revenue: round2(by.get(i)?.revenue ?? 0), orders: by.get(i)?.orders ?? 0 }));
};

// ---------- Orders ----------

export const ORDER_GROUPS: Record<FulfillmentStatus, AnalyticsOrderGroup> = {
  pending: 'pending',
  confirmed: 'processing',
  processing: 'processing',
  packed: 'processing',
  shipped: 'shipping',
  out_for_delivery: 'shipping',
  delivery_failed: 'delivery_failed',
  delivered: 'delivered',
  cancelled: 'cancelled',
  returned: 'returned',
};
const OPEN: AnalyticsOrderGroup[] = ['pending', 'processing', 'shipping', 'delivery_failed'];

interface StatusRow {
  _id: { period: 'cur' | 'prev'; status: FulfillmentStatus };
  orders: number;
  refunded: number;
}

const placedMatch = (me: Id, w: Window) => ({ 'fulfillments.seller': me, createdAt: { $gte: w.prevStart, $lt: w.end } });

/** Orders placed in the period and the one before, by the status of the seller's part. */
export const orderStatusesOf = async (me: Id, w: Window) =>
  Order.aggregate<StatusRow>([
    { $match: placedMatch(me, w) },
    {
      $project: {
        period: periodSwitch(w, '$createdAt'),
        status: { $first: { $map: { input: mine(me, '$fulfillments'), in: '$$this.status' } } },
        refunded: {
          $anyElementTrue: [
            { $map: { input: { $ifNull: ['$cancellations', []] }, as: 'c', in: { $and: [{ $gt: ['$$c.refund', null] }, { $gt: [{ $size: mine(me, '$$c.items') }, 0] }] } } },
          ],
        },
      },
    },
    { $match: { period: { $ne: 'none' } } },
    { $group: { _id: { period: '$period', status: '$status' }, orders: { $sum: 1 }, refunded: { $sum: { $cond: ['$refunded', 1, 0] } } } },
  ]);

export const orderFiguresOf = (rows: StatusRow[], period: 'cur' | 'prev'): OrderFigures => {
  const of = rows.filter((r) => r._id.period === period);
  const count = (groups: AnalyticsOrderGroup[]) => of.filter((r) => groups.includes(ORDER_GROUPS[r._id.status])).reduce((s, r) => s + r.orders, 0);
  return {
    total: of.reduce((s, r) => s + r.orders, 0),
    completed: count(['delivered']),
    pending: count(OPEN),
    cancelled: count(['cancelled', 'returned']),
  };
};

// ---------- Products ----------

const SORT_FIELD: Record<TopProductSort, string> = { revenue: 'revenue', units: 'unitsSold', orders: 'orders' };

/** The seller's best products of the period, by what was paid for and kept. Only their own products. */
export const topProductsOf = async (me: Id, w: Window, sort: TopProductSort, limit = 10): Promise<BeforeJson<TopProduct>[]> => {
  const [facet] = await Order.aggregate<{ top: (Omit<TopProduct, 'share' | 'stock' | 'slug'> & { product?: { stock?: number; slug?: string; image?: string; title?: string } | null })[]; total: { revenue: number }[] }>([
    { $match: { ...paidMatch(me, w), $or: [{ paidAt: { $gte: w.start, $lt: w.end } }, { paidAt: null, createdAt: { $gte: w.start, $lt: w.end } }] } },
    { $project: { paidOn: PAID_ON, items: 1, part: { $first: mine(me, '$fulfillments') } } },
    { $match: { paidOn: { $gte: w.start, $lt: w.end }, 'part.status': { $nin: ['cancelled', 'returned'] } } },
    { $unwind: '$items' },
    { $match: { 'items.seller': me } },
    { $addFields: { kept: { $max: [0, unitsLeft('$items')] } } },
    { $match: { kept: { $gt: 0 } } },
    {
      $group: {
        _id: '$items.product',
        title: { $last: '$items.title' },
        image: { $last: '$items.image' },
        unitsSold: { $sum: '$kept' },
        revenue: { $sum: { $multiply: ['$items.price', '$kept'] } },
        orderIds: { $addToSet: '$_id' },
      },
    },
    { $addFields: { orders: { $size: '$orderIds' } } },
    {
      $facet: {
        total: [{ $group: { _id: null, revenue: { $sum: '$revenue' } } }],
        top: [
          { $sort: { [SORT_FIELD[sort]]: -1, revenue: -1, _id: 1 } },
          { $limit: limit },
          // Only the seller's own product: a line whose product changed hands since shows without stock.
          { $lookup: { from: 'products', let: { id: '$_id' }, pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$_id', '$$id'] }, { $eq: ['$seller', me] }] } } }, { $project: { stock: 1, slug: 1, image: 1, title: 1 } }], as: 'product' } },
          { $project: { productId: { $toString: '$_id' }, _id: 0, title: 1, image: 1, unitsSold: 1, revenue: 1, orders: 1, product: { $first: '$product' } } },
        ],
      },
    },
  ]);
  const total = facet?.total[0]?.revenue ?? 0;
  return (facet?.top ?? []).map(({ product, ...p }) => ({
    productId: p.productId,
    title: product?.title || p.title,
    image: product?.image || p.image || '',
    slug: product?.slug ?? null,
    unitsSold: p.unitsSold,
    revenue: round2(p.revenue),
    orders: p.orders,
    stock: product ? (product.stock ?? 0) : null,
    share: total ? Math.round((p.revenue / total) * 1000) / 10 : 0,
  }));
};

// ---------- Recent orders ----------

interface RecentRow {
  _id: Id;
  orderNumber: string;
  createdAt: Date;
  paymentStatus: PaymentStatus;
  lines: { title: string; image?: string; quantity: number }[];
  part: { status: FulfillmentStatus; subtotal: number; discount?: number };
  refundedMine: boolean;
}

/** The latest orders of the period with the seller's products: only their lines and their part's amount. */
export const recentOrdersOf = async (me: Id, w: Window, limit = 8): Promise<BeforeJson<AnalyticsRecentOrder>[]> => {
  const rows = await Order.aggregate<RecentRow>([
    { $match: { 'fulfillments.seller': me, createdAt: { $gte: w.start, $lt: w.end } } },
    { $sort: { createdAt: -1 } },
    { $limit: limit },
    {
      $project: {
        orderNumber: 1,
        createdAt: 1,
        paymentStatus: 1,
        lines: { $map: { input: mine(me, '$items'), in: { title: '$$this.title', image: '$$this.image', quantity: '$$this.quantity' } } },
        part: { $first: mine(me, '$fulfillments') },
        refundedMine: {
          $anyElementTrue: [
            { $map: { input: { $ifNull: ['$cancellations', []] }, as: 'c', in: { $and: [{ $gt: ['$$c.refund', null] }, { $gt: [{ $size: mine(me, '$$c.items') }, 0] }] } } },
          ],
        },
      },
    },
  ]);
  return rows.map((o) => {
    const undone = o.part.status === 'cancelled' || o.part.status === 'returned';
    return {
      id: String(o._id),
      orderNumber: o.orderNumber,
      createdAt: o.createdAt,
      items: o.lines.slice(0, 3).map((l) => ({ title: l.title, image: l.image ?? '', quantity: l.quantity })),
      itemCount: o.lines.reduce((s, l) => s + l.quantity, 0),
      amount: round2(undone ? o.part.subtotal : o.part.subtotal - (o.part.discount ?? 0)),
      status: o.part.status,
      // A part cancelled before the money came was never paid for, even when the rest of the order was.
      paymentStatus: undone && o.paymentStatus === 'paid' && !o.refundedMine ? 'pending' : o.paymentStatus,
    };
  });
};

/** % change; null when there was nothing to compare with. */
export const changeOf = (current: number, previous: number) => {
  if (previous === 0) return current === 0 ? 0 : null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
};

export const objectId = (id: string) => new mongoose.Types.ObjectId(id);
