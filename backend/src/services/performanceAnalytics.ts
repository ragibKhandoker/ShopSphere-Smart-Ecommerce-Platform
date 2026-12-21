import type {
  BestSellerSort,
  Breakdown,
  CancelInitiator,
  CancellationAnalytics,
  CancellationFigures,
  CancelReason,
  FilterCategory,
  FilterProduct,
  FulfillmentStatus,
  ProductPerformance,
  ProductRanking,
  ProductTrends,
  PromotionAnalytics,
  PromotionFilter,
  PromotionRow,
  PromotionSide,
  ReturnAnalytics,
  ReturnFigures,
  ReturnReason,
  ReturnStatus,
  TopSellerSort,
} from '@shopsphere/shared';
import mongoose from 'mongoose';
import Campaign from '../models/Campaign.ts';
import Coupon from '../models/Coupon.ts';
import Order, { CANCEL_REASON_LABELS, RETURN_REASON_LABELS, unitsLeft } from '../models/Order.ts';
import Product from '../models/Product.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { loadCategoryTree, subtree, type CategoryTree } from './categoryTree.ts';
import { bucketIndex, changeOf, mine, moneyStages, PAID_ON, paidMatch, periodOf, periodSwitch, round2, type Window } from './sellerAnalytics.ts';

// Seller Performance Analytics (docs/SELLER_PERFORMANCE_ANALYTICS.md): best and top sellers, cancellations, returns and
// promotions of one shop, with MongoDB aggregation from its own part of real orders. The money rules are those of
// Store Analytics (sellerAnalytics.ts):
//   - Product sales: paid orders (paymentStatus paid or refunded), on the day they were paid; the seller's own lines;
//     units = quantity − cancelled − returned; value at the price they sold for, before coupons.
//   - Cancellations: orders PLACED in the period (one cohort), whatever happened to them since.
//   - Returns: the units SOLD in the period, and what of them came back (completed returns only).
//   - Promotions: the shop's paid orders with sales left (as in AOV), and what coupons and campaign prices took off.
// A seller only ever sees their own lines, their own package and its returns. Groups are counted in MongoDB; only
// per-product rows (a shop's own catalogue) come back to the app.

type Id = mongoose.Types.ObjectId;

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);
const sum = <T>(rows: T[], f: (r: T) => number) => rows.reduce((n, r) => n + f(r), 0);
const valueOf = (lines: unknown, qty: unknown = '$$this.quantity') => ({ $sum: { $map: { input: lines, in: { $multiply: ['$$this.price', qty] } } } });

// ---------- The shop's products and categories ----------

interface ProductMeta {
  _id: Id;
  title: string;
  image?: string;
  slug?: string;
  stock?: number;
  rating?: number;
  reviews?: number;
  categoryId?: Id | null;
}

const shopProducts = async (me: Id) =>
  (await Product.find({ seller: me }).select('title image slug stock rating reviews categoryId').lean()) as unknown as ProductMeta[];

const pathOf = (tree: CategoryTree, id?: Id | string | null) => {
  const node = id ? tree.byId.get(String(id)) : undefined;
  return node ? [...node.ancestors, node].map((n) => n.name).join(' › ') : null;
};

/** The categories the shop's products are in, and every category above them. */
const categoryOptions = (tree: CategoryTree, products: ProductMeta[]): FilterCategory[] => {
  const ids = new Set<string>();
  for (const p of products) {
    const node = p.categoryId ? tree.byId.get(String(p.categoryId)) : undefined;
    for (const n of node ? [...node.ancestors, node] : []) ids.add(n.id);
  }
  return [...ids].map((id) => ({ id, name: pathOf(tree, id)! })).sort((a, b) => a.name.localeCompare(b.name));
};

export interface Scope {
  product?: string;
  category?: string;
}

/** The products a filter keeps: null means all of them. A product id is only kept when it is the shop's. */
const scopeOf = (tree: CategoryTree, products: ProductMeta[], { product, category }: Scope): Id[] | null => {
  if (!product && !category) return null;
  let kept = products;
  if (product) kept = kept.filter((p) => String(p._id) === product);
  if (category) {
    const node = tree.byId.get(category);
    const ids = new Set(node ? subtree(node).map((n) => n.id) : []);
    kept = kept.filter((p) => p.categoryId && ids.has(String(p.categoryId)));
  }
  return kept.map((p) => p._id);
};

/** The seller's lines of an order in the filter. */
const scoped = (me: Id, input: string, scope: Id[] | null) =>
  scope ? { $filter: { input, cond: { $and: [{ $eq: ['$$this.seller', me] }, { $in: ['$$this.product', scope] }] } } } : mine(me, input);

const context = async (me: Id) => {
  const [tree, products] = await Promise.all([loadCategoryTree(), shopProducts(me)]);
  return { tree, products, byId: new Map(products.map((p) => [String(p._id), p])) };
};

const productOptions = (products: ProductMeta[]): FilterProduct[] =>
  products.map((p) => ({ id: String(p._id), title: p.title })).sort((a, b) => a.title.localeCompare(b.title));

// ---------- Product sales: one aggregation for every product view ----------

interface SalesRow {
  _id: { p: Id; period: 'cur' | 'prev' };
  title: string;
  image: string;
  eligible: number;
  returned: number;
  revenue: number;
  gross: number;
  orders: number;
}

/**
 * Per product and period (this one, the one before): units paid for and not cancelled (eligible), of them
 * returned, the value of what was kept, of everything eligible, and the orders it was in.
 */
const productSales = (me: Id, w: Window, scope: Id[] | null) =>
  Order.aggregate<SalesRow>([
    { $match: paidMatch(me, w) },
    { $project: { paidOn: PAID_ON, items: 1, part: { $first: mine(me, '$fulfillments') } } },
    { $addFields: { period: periodSwitch(w, '$paidOn') } },
    { $match: { period: { $ne: 'none' }, 'part.status': { $ne: 'cancelled' } } },
    { $unwind: '$items' },
    { $match: { 'items.seller': me, ...(scope && { 'items.product': { $in: scope } }) } },
    {
      $addFields: {
        eligible: { $max: [0, { $subtract: ['$items.quantity', { $ifNull: ['$items.cancelledQuantity', 0] }] }] },
        kept: { $max: [0, unitsLeft('$items')] },
      },
    },
    { $match: { eligible: { $gt: 0 } } },
    {
      $group: {
        _id: { p: '$items.product', period: '$period' },
        title: { $last: '$items.title' },
        image: { $last: '$items.image' },
        eligible: { $sum: '$eligible' },
        returned: { $sum: { $subtract: ['$eligible', '$kept'] } },
        revenue: { $sum: { $multiply: ['$items.price', '$kept'] } },
        gross: { $sum: { $multiply: ['$items.price', '$eligible'] } },
        orderIds: { $addToSet: '$_id' },
      },
    },
    { $project: { title: 1, image: 1, eligible: 1, returned: 1, revenue: 1, gross: 1, orders: { $size: '$orderIds' } } },
  ]);

const growthKey = (c: number | null) => (c === null ? Number.POSITIVE_INFINITY : c);

const BEST_SORTS: Record<BestSellerSort, (a: ProductPerformance, b: ProductPerformance) => number> = {
  units: (a, b) => b.unitsSold - a.unitsSold,
  revenue: (a, b) => b.revenue - a.revenue,
  orders: (a, b) => b.orders - a.orders,
  growth: (a, b) => growthKey(b.unitsGrowth) - growthKey(a.unitsGrowth) || 0,
};
const TOP_SORTS: Record<TopSellerSort, (a: ProductPerformance, b: ProductPerformance) => number> = {
  revenue: (a, b) => b.revenue - a.revenue,
  units: (a, b) => b.unitsSold - a.unitsSold,
  orders: (a, b) => b.orders - a.orders,
  // Lowest first; products without units last.
  return_rate: (a, b) => (a.returnRate ?? 101) - (b.returnRate ?? 101),
  growth: (a, b) => growthKey(b.revenueGrowth) - growthKey(a.revenueGrowth) || 0,
};

/**
 * The shop's products that sold in the period, ranked. Best sellers go by units kept by customers, top sellers by
 * commercial results (revenue first, with return rate and growth): the same figures, ranked differently.
 */
export const productRankingOf = async <S extends BestSellerSort | TopSellerSort>(
  me: Id,
  w: Window,
  kind: 'best' | 'top',
  { sort, category, page, limit }: { sort: S; category?: string; page: number; limit: number },
): Promise<BeforeJson<ProductRanking<S>>> => {
  const ctx = await context(me);
  const scope = scopeOf(ctx.tree, ctx.products, { category });
  const rows = scope && !scope.length ? [] : await productSales(me, w, scope);
  const prev = new Map(rows.filter((r) => r._id.period === 'prev').map((r) => [String(r._id.p), r]));
  const current = rows.filter((r) => r._id.period === 'cur');
  const totalRevenue = sum(current, (r) => r.revenue);

  const list: ProductPerformance[] = current.map((r) => {
    const id = String(r._id.p);
    const meta = ctx.byId.get(id);
    const before = prev.get(id);
    const unitsSold = r.eligible - r.returned;
    const previousUnits = before ? before.eligible - before.returned : 0;
    const previousRevenue = round2(before?.revenue ?? 0);
    return {
      productId: id,
      title: meta?.title || r.title,
      image: meta?.image || r.image || '',
      slug: meta?.slug ?? null,
      category: pathOf(ctx.tree, meta?.categoryId),
      unitsSold,
      returnedUnits: r.returned,
      orders: r.orders,
      revenue: round2(r.revenue),
      share: pct(r.revenue, totalRevenue) ?? 0,
      averagePrice: r.eligible ? round2(r.gross / r.eligible) : null,
      returnRate: pct(r.returned, r.eligible),
      stock: meta ? (meta.stock ?? 0) : null,
      rating: meta?.reviews ? round2(meta.rating ?? 0) : null,
      reviews: meta?.reviews ?? 0,
      previousUnits,
      previousRevenue,
      unitsGrowth: changeOf(unitsSold, previousUnits),
      revenueGrowth: changeOf(round2(r.revenue), previousRevenue),
    };
  });
  const by = (kind === 'best' ? BEST_SORTS : TOP_SORTS)[sort as never] as (a: ProductPerformance, b: ProductPerformance) => number;
  list.sort((a, b) => by(a, b) || b.revenue - a.revenue || a.title.localeCompare(b.title));

  const pages = Math.max(1, Math.ceil(list.length / limit));
  return {
    period: periodOf(w),
    sort,
    category: category ?? null,
    products: list.slice((page - 1) * limit, page * limit),
    page,
    pages,
    total: list.length,
    totals: {
      unitsSold: sum(list, (p) => p.unitsSold),
      returnedUnits: sum(list, (p) => p.returnedUnits),
      revenue: round2(totalRevenue),
      orders: await ordersWithSales(me, w, scope),
    },
    categories: categoryOptions(ctx.tree, ctx.products),
  } as unknown as BeforeJson<ProductRanking<S>>;
};

/** Distinct paid orders of the period with a unit of the filter's products (product rows can share orders). */
const ordersWithSales = async (me: Id, w: Window, scope: Id[] | null) => {
  if (scope && !scope.length) return 0;
  const [row] = await Order.aggregate<{ n: number }>([
    { $match: { ...paidMatch(me, w), $or: [{ paidAt: { $gte: w.start, $lt: w.end } }, { paidAt: null, createdAt: { $gte: w.start, $lt: w.end } }] } },
    { $project: { paidOn: PAID_ON, part: { $first: mine(me, '$fulfillments') }, lines: scoped(me, '$items', scope) } },
    { $match: { paidOn: { $gte: w.start, $lt: w.end }, 'part.status': { $ne: 'cancelled' } } },
    { $match: { $expr: { $anyElementTrue: [{ $map: { input: '$lines', in: { $gt: [{ $subtract: ['$$this.quantity', { $ifNull: ['$$this.cancelledQuantity', 0] }] }, 0] } } }] } } },
    { $count: 'n' },
  ]);
  return row?.n ?? 0;
};

/** The chosen products of the shop, bucket by bucket: units kept and their value. Other shops' ids are left out. */
export const productTrendsOf = async (me: Id, w: Window, ids: string[]): Promise<BeforeJson<ProductTrends>> => {
  const own = (await Product.find({ _id: { $in: ids }, seller: me }).select('title').lean()) as unknown as { _id: Id; title: string }[];
  const order = new Map(ids.map((id, i) => [id, i]));
  own.sort((a, b) => order.get(String(a._id))! - order.get(String(b._id))!);
  const rows = own.length
    ? await Order.aggregate<{ _id: { p: Id; b: number }; units: number; revenue: number }>([
        { $match: { ...paidMatch(me, w), $or: [{ paidAt: { $gte: w.start, $lt: w.end } }, { paidAt: null, createdAt: { $gte: w.start, $lt: w.end } }] } },
        { $project: { paidOn: PAID_ON, items: 1, part: { $first: mine(me, '$fulfillments') } } },
        { $match: { paidOn: { $gte: w.start, $lt: w.end }, 'part.status': { $ne: 'cancelled' } } },
        { $unwind: '$items' },
        { $match: { 'items.seller': me, 'items.product': { $in: own.map((p) => p._id) } } },
        { $addFields: { kept: { $max: [0, unitsLeft('$items')] } } },
        { $group: { _id: { p: '$items.product', b: bucketIndex(w, '$paidOn') }, units: { $sum: '$kept' }, revenue: { $sum: { $multiply: ['$items.price', '$kept'] } } } },
      ])
    : [];
  return {
    period: periodOf(w),
    unit: w.unit,
    products: own.map((p) => {
      const mineRows = rows.filter((r) => r._id.p.equals(p._id));
      const at = new Map(mineRows.map((r) => [r._id.b, r]));
      return {
        id: String(p._id),
        title: p.title,
        unitsSold: sum(mineRows, (r) => r.units),
        revenue: round2(sum(mineRows, (r) => r.revenue)),
        points: w.buckets.map((b, i) => ({ start: b.start, end: b.end, unitsSold: at.get(i)?.units ?? 0, revenue: round2(at.get(i)?.revenue ?? 0) })),
      };
    }),
  } as unknown as BeforeJson<ProductTrends>;
};

// ---------- Cancellations ----------

const INITIATOR_LABELS: Record<CancelInitiator, string> = { customer: 'Customer', seller: 'Your shop', admin: 'ShopSphere' };
const STATUS_LABELS: Record<FulfillmentStatus, string> = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  processing: 'Processing',
  packed: 'Packed',
  shipped: 'Shipped',
  out_for_delivery: 'Out for delivery',
  delivery_failed: 'Delivery failed',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  returned: 'Returned',
};

type Group = { _id: string | null; count: number; units: number; value: number };
const breakdown = <K extends string>(rows: Group[], label: (k: K) => string): Breakdown<K>[] =>
  rows
    .filter((r) => r._id !== null)
    .map((r) => ({ key: r._id as K, label: label(r._id as K), count: r.count, units: r.units, value: round2(r.value) }))
    .sort((a, b) => b.count - a.count || b.units - a.units || a.label.localeCompare(b.label));

const groupBy = (key: string) => ({ $group: { _id: key, count: { $sum: 1 }, units: { $sum: '$units' }, value: { $sum: '$value' } } });

/** Each cancellation of the shop's items in the filter, with who wanted it. */
const cancellationEvents = (me: Id, scope: Id[] | null) => ({
  $filter: {
    input: {
      $map: {
        input: { $ifNull: ['$cancellations', []] },
        as: 'c',
        in: {
          at: '$$c.at',
          // A request that was agreed to is the customer's wish.
          by: { $cond: [{ $eq: ['$$c.requested', true] }, 'customer', '$$c.role'] },
          reason: '$$c.reason',
          refund: { $gt: ['$$c.refund', null] },
          items: scoped(me, '$$c.items', scope),
        },
      },
    },
    as: 'e',
    cond: { $gt: [{ $size: '$$e.items' }, 0] },
  },
});

const figuresOf = (row?: { orders: number; cancelled: number; partly: number }): CancellationFigures => ({
  orders: row?.orders ?? 0,
  cancelledOrders: row?.cancelled ?? 0,
  partlyCancelledOrders: row?.partly ?? 0,
  rate: pct(row?.cancelled ?? 0, row?.orders ?? 0),
});

/**
 * Orders placed in the period with the shop's products, and what of them was cancelled. An order counts as
 * cancelled when nothing of the shop's items (in the filter) went ahead. `by` narrows the cancellations themselves.
 */
export const cancellationsOf = async (me: Id, w: Window, { by, ...filter }: Scope & { by?: CancelInitiator }): Promise<BeforeJson<CancellationAnalytics>> => {
  const ctx = await context(me);
  const scope = scopeOf(ctx.tree, ctx.products, filter);
  const cur = { period: 'cur' };
  const events = [{ $match: cur }, { $unwind: '$events' }, ...(by ? [{ $match: { 'events.by': by } }] : [])];
  const eventValue = {
    $addFields: {
      units: { $sum: '$events.items.quantity' },
      value: valueOf('$events.items'),
    },
  };
  const [facet] = scope && !scope.length
    ? [undefined]
    : await Order.aggregate<{
        figures: { _id: 'cur' | 'prev'; orders: number; cancelled: number; partly: number }[];
        trend: { _id: number; orders: number; cancelled: number }[];
        byInitiator: Group[];
        byReason: Group[];
        byStatus: Group[];
        impact: { _id: boolean; value: number }[];
        cancelledItems: { _id: Id; title: string; image: string; units: number; value: number }[];
        ordered: { _id: Id; title: string; image: string; units: number }[];
      }>([
        { $match: { 'fulfillments.seller': me, createdAt: { $gte: w.prevStart, $lt: w.end } } },
        {
          $project: {
            createdAt: 1,
            period: periodSwitch(w, '$createdAt'),
            part: { $first: mine(me, '$fulfillments') },
            lines: scoped(me, '$items', scope),
            events: cancellationEvents(me, scope),
          },
        },
        { $match: { period: { $ne: 'none' }, 'lines.0': { $exists: true } } },
        {
          $addFields: {
            ordered: { $sum: '$lines.quantity' },
            cancelledUnits: {
              $cond: [{ $eq: ['$part.status', 'cancelled'] }, { $sum: '$lines.quantity' }, { $sum: { $map: { input: '$lines', in: { $ifNull: ['$$this.cancelledQuantity', 0] } } } }],
            },
          },
        },
        { $addFields: { fully: { $gte: ['$cancelledUnits', '$ordered'] }, partly: { $and: [{ $gt: ['$cancelledUnits', 0] }, { $lt: ['$cancelledUnits', '$ordered'] }] } } },
        {
          $facet: {
            figures: [{ $group: { _id: '$period', orders: { $sum: 1 }, cancelled: { $sum: { $cond: ['$fully', 1, 0] } }, partly: { $sum: { $cond: ['$partly', 1, 0] } } } }],
            trend: [{ $match: cur }, { $group: { _id: bucketIndex(w, '$createdAt'), orders: { $sum: 1 }, cancelled: { $sum: { $cond: ['$fully', 1, 0] } } } }],
            byInitiator: [...events, eventValue, groupBy('$events.by')],
            byReason: [...events, eventValue, groupBy('$events.reason')],
            byStatus: [...events, eventValue, { $addFields: { status: { $first: '$events.items.previousStatus' } } }, groupBy('$status')],
            impact: [...events, eventValue, { $group: { _id: '$events.refund', value: { $sum: '$value' } } }],
            cancelledItems: [
              ...events,
              { $unwind: '$events.items' },
              {
                $group: {
                  _id: '$events.items.product',
                  title: { $last: '$events.items.title' },
                  image: { $last: '$events.items.image' },
                  units: { $sum: '$events.items.quantity' },
                  value: { $sum: { $multiply: ['$events.items.price', '$events.items.quantity'] } },
                },
              },
            ],
            ordered: [{ $match: cur }, { $unwind: '$lines' }, { $group: { _id: '$lines.product', title: { $last: '$lines.title' }, image: { $last: '$lines.image' }, units: { $sum: '$lines.quantity' } } }],
          },
        },
      ]);

  const current = figuresOf(facet?.figures.find((f) => f._id === 'cur'));
  const previous = figuresOf(facet?.figures.find((f) => f._id === 'prev'));
  const trendAt = new Map((facet?.trend ?? []).map((t) => [t._id, t]));
  const trend = w.buckets.map((b, i) => {
    const t = trendAt.get(i);
    return { start: b.start, end: b.end, orders: t?.orders ?? 0, cancelledOrders: t?.cancelled ?? 0, rate: pct(t?.cancelled ?? 0, t?.orders ?? 0) };
  });

  const cancelledAt = new Map((facet?.cancelledItems ?? []).map((c) => [String(c._id), c]));
  const products = (facet?.ordered ?? [])
    .map((o) => {
      const id = String(o._id);
      const meta = ctx.byId.get(id);
      const c = cancelledAt.get(id);
      return {
        id,
        title: meta?.title || o.title,
        image: meta?.image || o.image || '',
        category: pathOf(ctx.tree, meta?.categoryId),
        orderedUnits: o.units,
        cancelledUnits: c?.units ?? 0,
        rate: pct(c?.units ?? 0, o.units),
        value: round2(c?.value ?? 0),
      };
    })
    .filter((p) => p.cancelledUnits > 0)
    .sort((a, b) => b.cancelledUnits - a.cancelledUnits || b.value - a.value || a.title.localeCompare(b.title));

  const categories = new Map<string, Breakdown>();
  for (const p of products) {
    const name = p.category ?? 'No category';
    const row = categories.get(name) ?? { key: name, label: name, count: 0, units: 0, value: 0 };
    row.count += 1;
    row.units += p.cancelledUnits;
    row.value = round2(row.value + p.value);
    categories.set(name, row);
  }

  const byInitiator = breakdown<CancelInitiator>(facet?.byInitiator ?? [], (k) => INITIATOR_LABELS[k] ?? k);
  const byReason = breakdown<CancelReason>(facet?.byReason ?? [], (k) => CANCEL_REASON_LABELS[k] ?? k);
  const cancellations = sum(byInitiator, (b) => b.count);
  const worst = trend.filter((t) => t.rate !== null && t.cancelledOrders > 0).sort((a, b) => b.rate! - a.rate! || b.cancelledOrders - a.cancelledOrders)[0];
  const refunded = round2(facet?.impact.find((i) => i._id === true)?.value ?? 0);
  const beforePayment = round2(facet?.impact.find((i) => i._id === false)?.value ?? 0);

  return {
    period: periodOf(w),
    filters: { by: by ?? null, product: filter.product ?? null, category: filter.category ?? null },
    current,
    previous,
    rateChange: current.rate !== null && previous.rate !== null ? Math.round((current.rate - previous.rate) * 10) / 10 : null,
    cancellations,
    cancelledUnits: sum(byInitiator, (b) => b.units),
    impact: { total: round2(refunded + beforePayment), beforePayment, refunded },
    byInitiator,
    byReason,
    byStatus: breakdown<FulfillmentStatus>(facet?.byStatus ?? [], (k) => STATUS_LABELS[k] ?? k),
    byCategory: [...categories.values()].sort((a, b) => b.units - a.units || a.label.localeCompare(b.label)),
    products,
    trend,
    unit: w.unit,
    insights: {
      mostCancelledProduct: products[0]?.title ?? null,
      commonestReason: byReason[0]?.label ?? null,
      worstPeriod: worst ? { start: worst.start, end: worst.end, rate: worst.rate! } : null,
      sellerShare: pct(byInitiator.find((b) => b.key === 'seller')?.count ?? 0, cancellations),
    },
    options: { products: productOptions(ctx.products), categories: categoryOptions(ctx.tree, ctx.products) },
  } as unknown as BeforeJson<CancellationAnalytics>;
};

// ---------- Returns ----------

const RETURN_STATUS_LABELS: Record<ReturnStatus, string> = { requested: 'Waiting for an answer', approved: 'Approved, on its way back', rejected: 'Rejected', completed: 'Completed' };

const returnFigures = (row?: { sold: number; returned: number; orders: number; withReturns: number }): ReturnFigures => ({
  soldUnits: row?.sold ?? 0,
  returnedUnits: row?.returned ?? 0,
  rate: pct(row?.returned ?? 0, row?.sold ?? 0),
  orders: row?.orders ?? 0,
  ordersWithReturns: row?.withReturns ?? 0,
  orderRate: pct(row?.withReturns ?? 0, row?.orders ?? 0),
});

/**
 * The units sold in the period (paid for, not cancelled) and what of them came back. Only completed returns count
 * as returned; requested, approved and rejected ones are shown as requests. `status` narrows the requests.
 */
export const returnsOf = async (me: Id, w: Window, { status, ...filter }: Scope & { status?: ReturnStatus }): Promise<BeforeJson<ReturnAnalytics>> => {
  const ctx = await context(me);
  const scope = scopeOf(ctx.tree, ctx.products, filter);
  const cur = { period: 'cur' };
  const requests = [{ $match: cur }, { $unwind: '$rets' }, ...(status ? [{ $match: { 'rets.status': status } }] : []), { $addFields: { units: { $sum: '$rets.items.quantity' }, value: valueOf('$rets.items') } }];
  const [facet] = scope && !scope.length
    ? [undefined]
    : await Order.aggregate<{
        figures: { _id: 'cur' | 'prev'; sold: number; returned: number; orders: number; withReturns: number }[];
        trend: { _id: number; sold: number; returned: number }[];
        lines: { _id: Id; title: string; image: string; sold: number; returned: number }[];
        byStatus: Group[];
        byReason: Group[];
        refunds: { _id: null; returns: number; withoutReturn: number }[];
        requestItems: { _id: Id; count: number; units: number }[];
      }>([
        { $match: paidMatch(me, w) },
        {
          $project: {
            paidOn: PAID_ON,
            part: { $first: mine(me, '$fulfillments') },
            lines: scoped(me, '$items', scope),
            returns: 1,
            cancellations: 1,
          },
        },
        { $addFields: { period: periodSwitch(w, '$paidOn') } },
        { $match: { period: { $ne: 'none' }, 'part.status': { $ne: 'cancelled' } } },
        {
          $addFields: {
            sold: { $sum: { $map: { input: '$lines', in: { $max: [0, { $subtract: ['$$this.quantity', { $ifNull: ['$$this.cancelledQuantity', 0] }] }] } } } },
            returned: { $sum: { $map: { input: '$lines', in: { $ifNull: ['$$this.returnedQuantity', 0] } } } },
            // The returns of the shop's package, with only the items in the filter.
            rets: {
              $filter: {
                input: {
                  $map: {
                    input: { $filter: { input: { $ifNull: ['$returns', []] }, as: 'r', cond: { $eq: ['$$r.fulfillment', '$part._id'] } } },
                    as: 'r',
                    in: { status: '$$r.status', reason: '$$r.reason', refund: { $ifNull: ['$$r.refund.amount', 0] }, items: scoped(me, '$$r.items', scope) },
                  },
                },
                as: 'r',
                cond: { $gt: [{ $size: '$$r.items' }, 0] },
              },
            },
            refundedCancelled: {
              $sum: {
                $map: {
                  input: { $filter: { input: { $ifNull: ['$cancellations', []] }, as: 'c', cond: { $gt: ['$$c.refund', null] } } },
                  as: 'c',
                  in: valueOf(scoped(me, '$$c.items', scope)),
                },
              },
            },
          },
        },
        { $match: { sold: { $gt: 0 } } },
        {
          $facet: {
            figures: [{ $group: { _id: '$period', sold: { $sum: '$sold' }, returned: { $sum: '$returned' }, orders: { $sum: 1 }, withReturns: { $sum: { $cond: [{ $gt: ['$returned', 0] }, 1, 0] } } } }],
            trend: [{ $match: cur }, { $group: { _id: bucketIndex(w, '$paidOn'), sold: { $sum: '$sold' }, returned: { $sum: '$returned' } } }],
            lines: [
              { $match: cur },
              { $unwind: '$lines' },
              {
                $group: {
                  _id: '$lines.product',
                  title: { $last: '$lines.title' },
                  image: { $last: '$lines.image' },
                  sold: { $sum: { $max: [0, { $subtract: ['$lines.quantity', { $ifNull: ['$lines.cancelledQuantity', 0] }] }] } },
                  returned: { $sum: { $ifNull: ['$lines.returnedQuantity', 0] } },
                },
              },
            ],
            byStatus: [...requests, groupBy('$rets.status')],
            byReason: [...requests, groupBy('$rets.reason')],
            refunds: [
              { $match: cur },
              {
                $group: {
                  _id: null,
                  returns: { $sum: { $sum: { $map: { input: { $filter: { input: '$rets', cond: { $eq: ['$$this.status', 'completed'] } } }, in: '$$this.refund' } } } },
                  withoutReturn: { $sum: '$refundedCancelled' },
                },
              },
            ],
            requestItems: [...requests, { $unwind: '$rets.items' }, { $group: { _id: '$rets.items.product', count: { $sum: 1 }, units: { $sum: '$rets.items.quantity' } } }],
          },
        },
      ]);

  const current = returnFigures(facet?.figures.find((f) => f._id === 'cur'));
  const previous = returnFigures(facet?.figures.find((f) => f._id === 'prev'));
  const trendAt = new Map((facet?.trend ?? []).map((t) => [t._id, t]));
  const products = (facet?.lines ?? [])
    .map((l) => {
      const id = String(l._id);
      const meta = ctx.byId.get(id);
      return { id, title: meta?.title || l.title, image: meta?.image || l.image || '', category: pathOf(ctx.tree, meta?.categoryId), soldUnits: l.sold, returnedUnits: l.returned, rate: pct(l.returned, l.sold) };
    })
    .filter((p) => p.soldUnits > 0)
    .sort((a, b) => b.returnedUnits - a.returnedUnits || (b.rate ?? 0) - (a.rate ?? 0) || a.title.localeCompare(b.title));

  const requestsOf = new Map((facet?.requestItems ?? []).map((r) => [String(r._id), r]));
  const categories = new Map<string, Breakdown & { soldUnits: number; rate: number | null }>();
  for (const p of products) {
    const name = p.category ?? 'No category';
    const row = categories.get(name) ?? { key: name, label: name, count: 0, units: 0, value: 0, soldUnits: 0, rate: null };
    const asked = requestsOf.get(p.id);
    row.count += asked?.count ?? 0;
    row.units += p.returnedUnits;
    row.soldUnits += p.soldUnits;
    row.rate = pct(row.units, row.soldUnits);
    categories.set(name, row);
  }
  const byCategory = [...categories.values()].sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0) || b.units - a.units || a.label.localeCompare(b.label));
  const byStatus = breakdown<ReturnStatus>(facet?.byStatus ?? [], (k) => RETURN_STATUS_LABELS[k] ?? k);
  const count = (s: ReturnStatus) => byStatus.find((b) => b.key === s)?.count ?? 0;
  const returnedOnes = products.filter((p) => p.returnedUnits > 0);
  const byRate = [...products].sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0) || b.soldUnits - a.soldUnits);
  const refunds = facet?.refunds[0];

  return {
    period: periodOf(w),
    filters: { status: status ?? null, product: filter.product ?? null, category: filter.category ?? null },
    current,
    previous,
    requests: { total: sum(byStatus, (b) => b.count), requested: count('requested'), approved: count('approved'), rejected: count('rejected'), completed: count('completed') },
    refunds: { returns: round2(refunds?.returns ?? 0), withoutReturn: round2(refunds?.withoutReturn ?? 0) },
    byReason: breakdown<ReturnReason>(facet?.byReason ?? [], (k) => RETURN_REASON_LABELS[k] ?? k),
    byStatus,
    byCategory,
    products,
    trend: w.buckets.map((b, i) => {
      const t = trendAt.get(i);
      return { start: b.start, end: b.end, soldUnits: t?.sold ?? 0, returnedUnits: t?.returned ?? 0, rate: pct(t?.returned ?? 0, t?.sold ?? 0) };
    }),
    unit: w.unit,
    insights: {
      mostReturned: returnedOnes[0]?.title ?? null,
      highestRate: returnedOnes.length ? byRate[0].title : null,
      lowestRate: products.length ? [...byRate].reverse()[0].title : null,
      worstCategory: byCategory.find((c) => c.units > 0)?.label ?? null,
    },
    options: { products: productOptions(ctx.products), categories: categoryOptions(ctx.tree, ctx.products) },
  } as unknown as BeforeJson<ReturnAnalytics>;
};

// ---------- Promotions ----------

interface SideRow {
  _id: { period: 'cur' | 'prev'; promo: boolean };
  orders: number;
  revenue: number;
  units: number;
  coupon: number;
  campaign: number;
}

const sideOf = (row?: SideRow, discount = 0): PromotionSide => ({
  orders: row?.orders ?? 0,
  revenue: round2(row?.revenue ?? 0),
  units: row?.units ?? 0,
  discount: round2(discount),
  averageOrderValue: row?.orders ? round2(row.revenue / row.orders) : null,
  averageDiscount: row?.orders ? round2(discount / row.orders) : null,
});

const couponStatus = (c: { status?: string; expiresAt?: Date } | undefined, now: Date): PromotionRow['status'] => {
  if (!c) return 'unknown';
  if (c.status === 'disabled') return 'disabled';
  return c.expiresAt && c.expiresAt < now ? 'expired' : 'active';
};

/**
 * The shop's paid orders with sales left, with and without a promotion. A promotion took something off the shop's own
 * items: a coupon share on its package, or a campaign price on one of its lines. Free delivery isn't one: delivery is
 * ShopSphere's. Every coupon and campaign on ShopSphere is ShopSphere's; what they took off is shown as given, never as
 * sales they caused.
 */
export const promotionsOf = async (me: Id, w: Window, type: PromotionFilter = 'all', now = new Date()): Promise<BeforeJson<PromotionAnalytics>> => {
  const useCoupon = type !== 'campaign';
  const useCampaign = type !== 'coupon';
  const cur = { period: 'cur' };
  const [facet] = await Order.aggregate<{
    sides: SideRow[];
    trend: { _id: number; promo: number; other: number; discount: number }[];
    coupons: { _id: string; code: string; type: string; orders: number; units: number; sales: number; discount: number }[];
    campaigns: { _id: Id; name: string; orders: number; units: number; sales: number; discount: number }[];
    products: { _id: Id; title: string; revenue: number }[];
  }>([
    { $match: paidMatch(me, w) },
    ...moneyStages(me, { couponCode: 1, coupon: 1 }),
    { $addFields: { period: periodSwitch(w, '$paidOn') } },
    { $match: { period: { $ne: 'none' }, revenue: { $gt: 0 } } },
    { $addFields: { kept: { $map: { input: '$lines', in: { product: '$$this.product', title: '$$this.title', price: '$$this.price', campaign: '$$this.campaign', units: { $max: [0, unitsLeft('$$this')] } } } } } },
    {
      $addFields: {
        units: { $sum: '$kept.units' },
        couponCut: useCoupon ? '$discount' : 0,
        campaignCut: useCampaign
          ? { $sum: { $map: { input: '$kept', in: { $cond: [{ $gt: ['$$this.campaign', null] }, { $multiply: [{ $max: [0, { $subtract: ['$$this.campaign.regularPrice', '$$this.price'] }] }, '$$this.units'] }, 0] } } } }
          : 0,
      },
    },
    { $addFields: { promo: { $or: [{ $gt: ['$couponCut', 0] }, { $gt: ['$campaignCut', 0] }] } } },
    {
      $facet: {
        sides: [{ $group: { _id: { period: '$period', promo: '$promo' }, orders: { $sum: 1 }, revenue: { $sum: '$revenue' }, units: { $sum: '$units' }, coupon: { $sum: '$couponCut' }, campaign: { $sum: '$campaignCut' } } }],
        trend: [
          { $match: cur },
          {
            $group: {
              _id: bucketIndex(w, '$paidOn'),
              promo: { $sum: { $cond: ['$promo', '$revenue', 0] } },
              other: { $sum: { $cond: ['$promo', 0, '$revenue'] } },
              discount: { $sum: { $add: ['$couponCut', '$campaignCut'] } },
            },
          },
        ],
        coupons: [
          { $match: { ...cur, couponCut: { $gt: 0 } } },
          {
            $group: {
              _id: { $ifNull: [{ $toString: '$coupon.couponId' }, { $concat: ['code:', { $ifNull: ['$couponCode', ''] }] }] },
              code: { $last: '$couponCode' },
              type: { $last: '$coupon.type' },
              orders: { $sum: 1 },
              units: { $sum: '$units' },
              sales: { $sum: '$revenue' },
              discount: { $sum: '$couponCut' },
            },
          },
        ],
        campaigns: useCampaign
          ? [
              { $match: { ...cur, campaignCut: { $gt: 0 } } },
              { $unwind: '$kept' },
              { $match: { 'kept.campaign': { $ne: null }, 'kept.units': { $gt: 0 } } },
              {
                $group: {
                  _id: '$kept.campaign.campaignId',
                  name: { $last: '$kept.campaign.name' },
                  orderIds: { $addToSet: '$_id' },
                  units: { $sum: '$kept.units' },
                  sales: { $sum: { $multiply: ['$kept.price', '$kept.units'] } },
                  discount: { $sum: { $multiply: [{ $max: [0, { $subtract: ['$kept.campaign.regularPrice', '$kept.price'] }] }, '$kept.units'] } },
                },
              },
              { $project: { name: 1, units: 1, sales: 1, discount: 1, orders: { $size: '$orderIds' } } },
            ]
          : [{ $match: { _id: null } }],
        products: [
          { $match: { ...cur, promo: true } },
          { $unwind: '$kept' },
          { $match: { 'kept.units': { $gt: 0 } } },
          { $group: { _id: '$kept.product', title: { $last: '$kept.title' }, revenue: { $sum: { $multiply: ['$kept.price', '$kept.units'] } } } },
          { $sort: { revenue: -1, _id: 1 } },
          { $limit: 1 },
        ],
      },
    },
  ]);

  const side = (period: 'cur' | 'prev', promo: boolean) => facet?.sides.find((s) => s._id.period === period && s._id.promo === promo);
  const promoRow = side('cur', true);
  const otherRow = side('cur', false);
  const couponDiscount = round2((promoRow?.coupon ?? 0) + (otherRow?.coupon ?? 0));
  const campaignDiscount = round2((promoRow?.campaign ?? 0) + (otherRow?.campaign ?? 0));
  const discount = round2(couponDiscount + campaignDiscount);
  const orders = (promoRow?.orders ?? 0) + (otherRow?.orders ?? 0);
  const prevOrders = (side('prev', true)?.orders ?? 0) + (side('prev', false)?.orders ?? 0);
  const totalRevenue = (promoRow?.revenue ?? 0) + (otherRow?.revenue ?? 0);

  const couponIds = (facet?.coupons ?? []).map((c) => c._id).filter((id) => mongoose.isValidObjectId(id));
  const campaignIds = (facet?.campaigns ?? []).map((c) => c._id);
  const [coupons, campaigns] = await Promise.all([
    couponIds.length ? Coupon.find({ _id: { $in: couponIds } }).select('code category status expiresAt').lean() : [],
    campaignIds.length ? Campaign.find({ _id: { $in: campaignIds } }).select('name campaignType status').lean() : [],
  ]);
  const couponOf = new Map((coupons as unknown as { _id: Id; code: string; category: string; status: string; expiresAt?: Date }[]).map((c) => [String(c._id), c]));
  const campaignOf = new Map((campaigns as unknown as { _id: Id; name: string; campaignType: string; status: string }[]).map((c) => [String(c._id), c]));

  const row = (r: { orders: number; units: number; sales: number; discount: number }) => ({
    orders: r.orders,
    units: r.units,
    sales: round2(r.sales),
    discount: round2(r.discount),
    averageOrderValue: r.orders ? round2(r.sales / r.orders) : null,
    share: pct(r.sales, totalRevenue) ?? 0,
  });
  const promotions: PromotionRow[] = [
    ...(facet?.coupons ?? []).map((c): PromotionRow => {
      const doc = couponOf.get(c._id);
      return { key: `coupon:${c._id}`, kind: 'coupon', name: doc?.code ?? c.code ?? 'Coupon', type: c.type as PromotionRow['type'], category: doc?.category ?? null, status: couponStatus(doc, now), ...row(c) };
    }),
    ...(facet?.campaigns ?? []).map((c): PromotionRow => {
      const doc = campaignOf.get(String(c._id));
      return {
        key: `campaign:${c._id}`,
        kind: 'campaign',
        name: doc?.name ?? c.name,
        type: (doc?.campaignType ?? 'custom') as PromotionRow['type'],
        category: null,
        status: (doc?.status ?? 'unknown') as PromotionRow['status'],
        ...row(c),
      };
    }),
  ].sort((a, b) => b.sales - a.sales || b.orders - a.orders || a.name.localeCompare(b.name));

  const top = (f: (r: PromotionRow) => number | null) => [...promotions].filter((r) => (f(r) ?? 0) > 0).sort((a, b) => (f(b) ?? 0) - (f(a) ?? 0))[0]?.name ?? null;
  const trendAt = new Map((facet?.trend ?? []).map((t) => [t._id, t]));

  return {
    period: periodOf(w),
    type,
    summary: {
      orders,
      promoOrders: promoRow?.orders ?? 0,
      promoRate: pct(promoRow?.orders ?? 0, orders),
      previousPromoRate: pct(side('prev', true)?.orders ?? 0, prevOrders),
      promoRevenue: round2(promoRow?.revenue ?? 0),
      otherRevenue: round2(otherRow?.revenue ?? 0),
      discount,
      couponDiscount,
      campaignDiscount,
      averageDiscount: promoRow?.orders ? round2(discount / promoRow.orders) : null,
    },
    promo: sideOf(promoRow, discount),
    other: sideOf(otherRow, 0),
    promotions,
    trend: w.buckets.map((b, i) => {
      const t = trendAt.get(i);
      return { start: b.start, end: b.end, promoRevenue: round2(t?.promo ?? 0), otherRevenue: round2(t?.other ?? 0), discount: round2(t?.discount ?? 0) };
    }),
    unit: w.unit,
    insights: {
      mostUsed: top((r) => r.orders),
      topRevenue: top((r) => r.sales),
      topDiscount: top((r) => r.discount),
      topAverageOrder: top((r) => r.averageOrderValue),
      bestProduct: facet?.products[0]?.title ?? null,
    },
  } as unknown as BeforeJson<PromotionAnalytics>;
};
