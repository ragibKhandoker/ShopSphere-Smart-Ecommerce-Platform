import type {
  BusyHours,
  CategoryLevel,
  CategoryPerformance,
  CategorySort,
  CustomerGrowth,
  LocationAnalytics,
  LocationLevel,
  LocationPoint,
  LocationRow,
  LocationSort,
  RepeatCustomer,
} from '@shopsphere/shared';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import Category from '../models/Category.js';
import Order from '../models/Order.ts';
import Product from '../models/Product.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { BD_DISTRICTS, districtOf, isBangladesh, placeKey, type District } from '../utils/bdGeography.ts';
import { bucketIndex, changeOf, mine, moneyStages, PAID_ON, paidMatch, round2, TZ, type Window } from './sellerAnalytics.ts';

// Advanced Store Analytics (docs/SELLER_ANALYTICS.md): categories, busy hours, order locations and customer growth of
// one shop, worked out with MongoDB aggregation from its own part of real orders. Money follows the same rules as the
// rest of Store Analytics (sellerAnalytics.ts): a *qualifying purchase* is a paid order part with revenue left after
// coupons and refunds, counted on the day it was paid. Busy hours go by when the order was placed.

type Id = mongoose.Types.ObjectId;
const UNDONE = ['cancelled', 'returned'];

/** Paid orders of the seller in the period itself (not the one before). */
const currentPaid = (me: Id, w: Window) => ({
  ...paidMatch(me, w),
  $or: [{ paidAt: { $gte: w.start, $lt: w.end } }, { paidAt: null, createdAt: { $gte: w.start, $lt: w.end } }],
});
const inWindow = (w: Window) => ({ $gte: w.start, $lt: w.end });

// ---------- Categories ----------

interface CategoryRow {
  _id: Id | null;
  unitsSold: number;
  revenue: number;
  productsSold: number;
  orders: number;
}

/** The group a category id counts under: itself, or its top-level category. */
const groupStages = (level: CategoryLevel) => [
  { $graphLookup: { from: 'categories', startWith: '$categoryId', connectFromField: 'parentId', connectToField: '_id', as: 'chain' } },
  {
    $addFields: {
      groupId:
        level === 'exact'
          ? '$categoryId'
          : { $ifNull: [{ $first: { $map: { input: { $filter: { input: '$chain', cond: { $eq: ['$$this.parentId', null] } } }, in: '$$this._id' } } }, '$categoryId'] },
    },
  },
];

export const categoriesOf = async (me: Id, w: Window, sort: CategorySort, level: CategoryLevel) => {
  const [sold, listed, categories] = await Promise.all([
    Order.aggregate<CategoryRow>(
      [
        { $match: currentPaid(me, w) },
        { $project: { paidOn: PAID_ON, items: 1, part: { $first: mine(me, '$fulfillments') } } },
        { $match: { paidOn: inWindow(w), 'part.status': { $nin: UNDONE } } },
        { $unwind: '$items' },
        { $match: { 'items.seller': me } },
        { $addFields: { kept: { $max: [0, { $subtract: ['$items.quantity', { $ifNull: ['$items.cancelledQuantity', 0] }] }] } } },
        { $match: { kept: { $gt: 0 } } },
        // One row per product, with the orders it was in.
        { $group: { _id: '$items.product', unitsSold: { $sum: '$kept' }, revenue: { $sum: { $multiply: ['$items.price', '$kept'] } }, orderIds: { $addToSet: '$_id' } } },
        // Its category now: only the seller's own product (a removed product counts without one).
        { $lookup: { from: 'products', let: { id: '$_id' }, pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$_id', '$$id'] }, { $eq: ['$seller', me] }] } } }, { $project: { categoryId: 1 } }], as: 'product' } },
        { $addFields: { categoryId: { $ifNull: [{ $first: '$product.categoryId' }, null] } } },
        ...groupStages(level),
        // An order with two products of a category counts once for it.
        {
          $group: {
            _id: '$groupId',
            unitsSold: { $sum: '$unitsSold' },
            revenue: { $sum: '$revenue' },
            productsSold: { $sum: 1 },
            orderSets: { $push: '$orderIds' },
          },
        },
        { $project: { unitsSold: 1, revenue: 1, productsSold: 1, orders: { $size: { $reduce: { input: '$orderSets', initialValue: [], in: { $setUnion: ['$$value', '$$this'] } } } } } },
      ],
      { allowDiskUse: true },
    ),
    Product.aggregate<{ _id: Id | null; products: number }>([
      { $match: { seller: me, status: { $ne: 'archived' } } },
      { $group: { _id: '$categoryId', products: { $sum: 1 } } },
      { $addFields: { categoryId: '$_id' } },
      ...groupStages(level),
      { $group: { _id: '$groupId', products: { $sum: '$products' } } },
    ]),
    // The category tree is small (admins keep it): names and paths come from it.
    Category.find().select('name parentId').lean() as Promise<unknown> as Promise<{ _id: Id; name: string; parentId: Id | null }[]>,
  ]);

  const byId = new Map(categories.map((c) => [String(c._id), c]));
  const pathOf = (id: string | null) => {
    const path: string[] = [];
    for (let c = id ? byId.get(id) : undefined; c && path.length < 10; c = c.parentId ? byId.get(String(c.parentId)) : undefined) path.unshift(c.name);
    return path;
  };
  const rows = new Map<string, Omit<BeforeJson<CategoryPerformance>, 'share' | 'averagePerProduct'>>();
  const row = (id: Id | null) => {
    const key = id ? String(id) : 'none';
    if (!rows.has(key)) {
      const path = pathOf(id ? String(id) : null);
      rows.set(key, {
        categoryId: id ? String(id) : null,
        name: path.at(-1) ?? 'No category / removed products',
        path,
        products: 0,
        productsSold: 0,
        unitsSold: 0,
        orders: 0,
        revenue: 0,
      });
    }
    return rows.get(key)!;
  };
  for (const l of listed) row(l._id).products += l.products;
  for (const s of sold) Object.assign(row(s._id), { productsSold: s.productsSold, unitsSold: s.unitsSold, orders: s.orders, revenue: round2(s.revenue) });

  const total = sold.reduce((n, s) => n + s.revenue, 0);
  const list: BeforeJson<CategoryPerformance>[] = [...rows.values()].map((r) => ({
    ...r,
    share: total ? Math.round((r.revenue / total) * 1000) / 10 : 0,
    averagePerProduct: r.products ? round2(r.revenue / r.products) : null,
  }));
  const key: Record<CategorySort, (c: BeforeJson<CategoryPerformance>) => number> = {
    revenue: (c) => c.revenue,
    units: (c) => c.unitsSold,
    orders: (c) => c.orders,
    average: (c) => c.averagePerProduct ?? -1,
  };
  list.sort((a, b) => key[sort](b) - key[sort](a) || b.revenue - a.revenue || a.name.localeCompare(b.name));
  // Distinct orders over every category (an order can be in two): those with something of the seller's kept.
  const [orders] = await Order.aggregate<{ n: number }>([
    { $match: currentPaid(me, w) },
    { $project: { paidOn: PAID_ON, part: { $first: mine(me, '$fulfillments') }, lines: mine(me, '$items') } },
    { $match: { paidOn: inWindow(w), 'part.status': { $nin: UNDONE } } },
    { $match: { $expr: { $anyElementTrue: [{ $map: { input: '$lines', in: { $gt: ['$$this.quantity', { $ifNull: ['$$this.cancelledQuantity', 0] }] } } }] } } },
    { $count: 'n' },
  ]);
  return {
    categories: list,
    totals: {
      revenue: round2(total),
      unitsSold: sold.reduce((n, s) => n + s.unitsSold, 0),
      orders: orders?.n ?? 0,
      products: listed.reduce((n, l) => n + l.products, 0),
    },
  };
};

// ---------- Busy hours ----------

/** Saturday first. Mongo's $dayOfWeek: 1 = Sunday … 7 = Saturday. */
export const WEEK = ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];
export const SLOTS = [0, 3, 6, 9, 12, 15, 18, 21];

export const busyHoursOf = async (me: Id, w: Window): Promise<Omit<BeforeJson<BusyHours>, 'period'>> => {
  const rows = await Order.aggregate<{ _id: { d: number; s: number }; orders: number; sales: number }>([
    { $match: { 'fulfillments.seller': me, createdAt: inWindow(w) } },
    ...moneyStages(me, { createdAt: 1, paymentStatus: 1 }),
    // Orders the seller still has: one cancelled before anything happened is not business.
    { $match: { 'part.status': { $nin: UNDONE } } },
    {
      $group: {
        _id: { d: { $dayOfWeek: { date: '$createdAt', timezone: TZ } }, s: { $floor: { $divide: [{ $hour: { date: '$createdAt', timezone: TZ } }, 3] } } },
        orders: { $sum: 1 },
        sales: { $sum: { $cond: [{ $in: ['$paymentStatus', ['paid', 'refunded']] }, '$revenue', 0] } },
      },
    },
  ]);
  const cells = WEEK.map(() => SLOTS.map(() => ({ orders: 0, sales: 0 })));
  for (const r of rows) cells[r._id.d % 7][r._id.s] = { orders: r.orders, sales: round2(r.sales) };

  const dayTotals = cells.map((d) => d.reduce((n, c) => n + c.orders, 0));
  const slotTotals = SLOTS.map((_, s) => cells.reduce((n, d) => n + d[s].orders, 0));
  const total = dayTotals.reduce((a, b) => a + b, 0);
  const argmax = (a: number[]) => a.indexOf(Math.max(...a));
  let peak: { day: number; slot: number; orders: number } | null = null;
  cells.forEach((d, day) => d.forEach((c, slot) => {
    if (c.orders && (!peak || c.orders > peak.orders)) peak = { day, slot, orders: c.orders };
  }));
  const hours = Math.max((w.end.getTime() - w.start.getTime()) / 3_600_000, 1);
  return {
    timezone: TZ,
    days: WEEK,
    slots: SLOTS,
    cells,
    totals: { orders: total, sales: round2(cells.flat().reduce((n, c) => n + c.sales, 0)) },
    insights: {
      busiestDay: total ? argmax(dayTotals) : null,
      quietestDay: total ? dayTotals.indexOf(Math.min(...dayTotals)) : null,
      busiestSlot: total ? argmax(slotTotals) : null,
      peak,
      averagePerHour: Math.round((total / hours) * 100) / 100,
    },
  };
};

// ---------- Locations ----------

interface PlaceRow {
  _id: { country: string; state: string; city: string };
  country: string;
  state: string;
  city: string;
  orders: number;
  revenue: number;
  users: Id[];
}

const titleCase = (s: string) => s.trim().replace(/\s+/g, ' ').replace(/(^|[\s-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());

interface Place {
  country: string;
  bd: boolean;
  district: District | null;
  state: string;
  city: string;
  orders: number;
  revenue: number;
  users: string[];
}

export interface LocationQuery {
  groupBy: LocationLevel;
  sort: LocationSort;
  division?: string;
  district?: string;
  city?: string;
  page: number;
  limit: number;
}

/** Where the seller's paid orders went: by division, district or city. Never a street, name or phone. */
export const locationsOf = async (me: Id, w: Window, q: LocationQuery): Promise<Omit<BeforeJson<LocationAnalytics>, 'period'>> => {
  const lower = (f: string) => ({ $toLower: { $trim: { input: { $ifNull: [f, ''] } } } });
  const groups = await Order.aggregate<PlaceRow>(
    [
      { $match: currentPaid(me, w) },
      ...moneyStages(me, { user: 1, country: '$shippingAddress.country', state: '$shippingAddress.state', city: '$shippingAddress.city' }),
      { $match: { paidOn: inWindow(w), revenue: { $gt: 0 } } },
      {
        $group: {
          _id: { country: lower('$country'), state: lower('$state'), city: lower('$city') },
          country: { $first: '$country' },
          state: { $first: '$state' },
          city: { $first: '$city' },
          orders: { $sum: 1 },
          revenue: { $sum: '$revenue' },
          users: { $addToSet: '$user' },
        },
      },
    ],
    { allowDiskUse: true },
  );

  const all: Place[] = groups.map((g) => {
    const bd = isBangladesh(g.country);
    return {
      country: bd ? 'Bangladesh' : titleCase(g.country ?? ''),
      bd,
      // The State / District field names the district; some people type it in the city field.
      district: bd ? (districtOf(g.state) ?? districtOf(g.city)) : null,
      state: titleCase(g.state ?? ''),
      city: titleCase(g.city ?? '') || 'Not given',
      orders: g.orders,
      revenue: g.revenue,
      users: g.users.map(String),
    };
  });

  const divisions = [...new Set(all.map((p) => p.district?.division).filter(Boolean) as string[])].sort();
  const inDivision = all.filter((p) => !q.division || p.district?.division === q.division);
  const districts = [...new Map(inDivision.filter((p) => p.district).map((p) => [p.district!.name, { name: p.district!.name, division: p.district!.division }])).values()].sort((a, b) => a.name.localeCompare(b.name));
  const inDistrict = inDivision.filter((p) => !q.district || p.district?.name === q.district);
  const cities = [...new Set(inDistrict.map((p) => p.city))].sort();
  const places = inDistrict.filter((p) => !q.city || placeKey(p.city) === placeKey(q.city));

  const where = (p: Place) => (p.district ? p.district.name : p.bd ? p.state || 'Not given' : `${p.state ? `${p.state}, ` : ''}${p.country || 'Unknown country'}`);
  const keyOf: Record<LocationLevel, (p: Place) => { key: string; label: string; division: string | null; district: string | null; city: string | null }> = {
    division: (p) =>
      p.district
        ? { key: `div:${p.district.division}`, label: `${p.district.division} Division`, division: p.district.division, district: null, city: null }
        : { key: `other:${placeKey(where(p))}`, label: `${where(p)} (division not known)`, division: null, district: null, city: null },
    district: (p) =>
      p.district
        ? { key: `dis:${p.district.name}`, label: p.district.name, division: p.district.division, district: p.district.name, city: null }
        : { key: `other:${placeKey(where(p))}`, label: `${where(p)} (not a recognised district)`, division: null, district: null, city: null },
    city: (p) => ({
      key: `city:${placeKey(where(p))}:${placeKey(p.city)}`,
      label: `${p.city}, ${where(p)}`,
      division: p.district?.division ?? null,
      district: p.district?.name ?? null,
      city: p.city,
    }),
  };
  const rollUp = (level: LocationLevel, list: Place[]) => {
    const out = new Map<string, Omit<LocationRow, 'customers' | 'share'> & { users: Set<string> }>();
    for (const p of list) {
      const k = keyOf[level](p);
      const r = out.get(k.key) ?? { ...k, country: p.country, orders: 0, revenue: 0, users: new Set<string>() };
      r.orders += p.orders;
      r.revenue += p.revenue;
      for (const u of p.users) r.users.add(u);
      out.set(k.key, r);
    }
    return [...out.values()];
  };

  const revenue = places.reduce((n, p) => n + p.revenue, 0);
  const customers = new Set(places.flatMap((p) => p.users)).size;
  const sorters: Record<LocationSort, (r: { orders: number; revenue: number; users: Set<string> }) => number> = {
    orders: (r) => r.orders,
    revenue: (r) => r.revenue,
    customers: (r) => r.users.size,
  };
  const ranked = rollUp(q.groupBy, places).sort((a, b) => sorters[q.sort](b) - sorters[q.sort](a) || b.revenue - a.revenue || a.label.localeCompare(b.label));
  const pages = Math.max(1, Math.ceil(ranked.length / q.limit));
  const page = Math.min(q.page, pages);
  const top = (level: LocationLevel, list: Place[]) => rollUp(level, list).sort((a, b) => b.orders - a.orders || b.revenue - a.revenue)[0];

  const points: BeforeJson<LocationPoint>[] = rollUp('district', places.filter((p) => p.district)).map((r) => {
    const d = BD_DISTRICTS.find((x) => x.name === r.district)!;
    return { district: d.name, division: d.division, lat: d.lat, lng: d.lng, orders: r.orders, customers: r.users.size, revenue: round2(r.revenue) };
  });

  return {
    groupBy: q.groupBy,
    sort: q.sort,
    filters: { division: q.division ?? null, district: q.district ?? null, city: q.city ?? null },
    summary: {
      orders: places.reduce((n, p) => n + p.orders, 0),
      revenue: round2(revenue),
      customers,
      locations: ranked.length,
      mostActiveCity: top('city', places)?.label ?? null,
      mostActiveDistrict: top('district', places.filter((p) => p.district))?.label ?? null,
      unmappedOrders: places.filter((p) => !p.district).reduce((n, p) => n + p.orders, 0),
    },
    rows: ranked.slice((page - 1) * q.limit, page * q.limit).map(({ users, ...r }) => ({
      ...r,
      revenue: round2(r.revenue),
      customers: users.size,
      share: revenue ? Math.round((r.revenue / revenue) * 1000) / 10 : 0,
    })),
    page,
    pages,
    total: ranked.length,
    points,
    options: { divisions, districts, cities },
  };
};

// ---------- Customers ----------

/** The same customer always gets the same label in one shop; another shop's label for them differs. Names nobody. */
const customerLabel = (seller: Id, user: Id) =>
  `Customer ${crypto
    .createHmac('sha256', process.env.JWT_ACCESS_SECRET || 'shopsphere-analytics')
    .update(`${seller}:${user}`)
    .digest('hex')
    .slice(0, 6)
    .toUpperCase()}`;

interface GrowthFacet {
  summary: { total: number; active: number; newCustomers: number; returning: number; previous: number; multi: number; orders: number; revenue: number; before: number }[];
  buckets: { _id: number; newCustomers: number; returning: number }[];
  top: { _id: Id; orders: number; revenue: number }[];
}

export const customerGrowthOf = async (me: Id, w: Window): Promise<Omit<BeforeJson<CustomerGrowth>, 'period'>> => {
  const cur = { $and: [{ $gte: ['$paidOn', w.start] }, { $lt: ['$paidOn', w.end] }] };
  const [facet] = await Order.aggregate<GrowthFacet>(
    [
      // Every qualifying purchase from this shop up to the end of the period: a customer's first one decides new or returning.
      { $match: { 'items.seller': me, paymentStatus: { $in: ['paid', 'refunded'] }, $or: [{ paidAt: { $lt: w.end } }, { paidAt: null, createdAt: { $lt: w.end } }] } },
      ...moneyStages(me, { user: 1 }),
      { $match: { revenue: { $gt: 0 }, paidOn: { $lt: w.end } } },
      {
        $project: {
          user: 1,
          paidOn: 1,
          revenue: 1,
          cur,
          prev: { $and: [{ $gte: ['$paidOn', w.prevStart] }, { $lt: ['$paidOn', w.prevEnd] }] },
          bucket: { $cond: [cur, bucketIndex(w, '$paidOn'), null] },
        },
      },
      {
        $group: {
          _id: '$user',
          first: { $min: '$paidOn' },
          curOrders: { $sum: { $cond: ['$cur', 1, 0] } },
          curRevenue: { $sum: { $cond: ['$cur', '$revenue', 0] } },
          prevOrders: { $sum: { $cond: ['$prev', 1, 0] } },
          buckets: { $addToSet: '$bucket' },
        },
      },
      { $addFields: { firstBucket: { $cond: [{ $gte: ['$first', w.start] }, bucketIndex(w, '$first'), null] } } },
      {
        $facet: {
          summary: [
            {
              $group: {
                _id: null,
                total: { $sum: 1 },
                active: { $sum: { $cond: [{ $gt: ['$curOrders', 0] }, 1, 0] } },
                newCustomers: { $sum: { $cond: [{ $gte: ['$first', w.start] }, 1, 0] } },
                returning: { $sum: { $cond: [{ $and: [{ $gt: ['$curOrders', 0] }, { $lt: ['$first', w.start] }] }, 1, 0] } },
                previous: { $sum: { $cond: [{ $gt: ['$prevOrders', 0] }, 1, 0] } },
                multi: { $sum: { $cond: [{ $gte: ['$curOrders', 2] }, 1, 0] } },
                orders: { $sum: '$curOrders' },
                revenue: { $sum: '$curRevenue' },
                before: { $sum: { $cond: [{ $lt: ['$first', w.start] }, 1, 0] } },
              },
            },
          ],
          buckets: [
            { $unwind: '$buckets' },
            { $match: { buckets: { $ne: null } } },
            {
              $group: {
                _id: '$buckets',
                newCustomers: { $sum: { $cond: [{ $eq: ['$firstBucket', '$buckets'] }, 1, 0] } },
                returning: { $sum: { $cond: [{ $eq: ['$firstBucket', '$buckets'] }, 0, 1] } },
              },
            },
          ],
          top: [{ $match: { curOrders: { $gte: 2 } } }, { $sort: { curRevenue: -1, curOrders: -1, _id: 1 } }, { $limit: 5 }, { $project: { orders: '$curOrders', revenue: '$curRevenue' } }],
        },
      },
    ],
    { allowDiskUse: true },
  );

  const s = facet?.summary[0] ?? { total: 0, active: 0, newCustomers: 0, returning: 0, previous: 0, multi: 0, orders: 0, revenue: 0, before: 0 };
  const by = new Map((facet?.buckets ?? []).map((b) => [b._id, b]));
  let running = s.before;
  const points = w.buckets.map((b, i) => {
    const n = by.get(i)?.newCustomers ?? 0;
    running += n;
    return { start: b.start, end: b.end, newCustomers: n, returningCustomers: by.get(i)?.returning ?? 0, totalCustomers: running };
  });
  const topRepeatCustomers: RepeatCustomer[] = (facet?.top ?? []).map((t) => ({ label: customerLabel(me, t._id), orders: t.orders, revenue: round2(t.revenue) }));
  return {
    unit: w.unit,
    summary: {
      totalCustomers: s.total,
      activeCustomers: s.active,
      newCustomers: s.newCustomers,
      returningCustomers: s.returning,
      previousCustomers: s.previous,
      growthRate: changeOf(s.active, s.previous),
      repeatPurchaseRate: s.active ? Math.round((s.multi / s.active) * 1000) / 10 : null,
      multiOrderCustomers: s.multi,
      averageOrdersPerCustomer: s.active ? Math.round((s.orders / s.active) * 100) / 100 : 0,
      averageRevenuePerCustomer: s.active ? round2(s.revenue / s.active) : 0,
    },
    points,
    topRepeatCustomers,
  };
};
