import type {
  ConversionEstimate,
  DiscoveryDevice,
  DiscoveryInsight,
  DiscoveryOverview,
  DiscoveryProduct,
  FailedSearchAnalytics,
  FailedSearchRow,
  FailedSearchSort,
  FilterCategory,
  FilterProduct,
  ProductViewAnalytics,
  ProductViewRow,
  ProductViewSort,
  ProductViewSource,
  SearchScope,
  WishlistAnalytics,
  WishlistAnalyticsSort,
  WishlistRow,
} from '@shopsphere/shared';
import mongoose from 'mongoose';
import { attributionDays, minConversionSample, productViewDays, searchEventDays, viewSessionMinutes, wishlistEventDays } from '../config/discoveryConfig.ts';
import Order, { unitsLeft } from '../models/Order.ts';
import Product, { LISTED, LIVE } from '../models/Product.js';
import ProductInteraction from '../models/ProductInteraction.ts';
import ProductView from '../models/ProductView.ts';
import SearchEvent from '../models/SearchEvent.ts';
import Wishlist from '../models/Wishlist.ts';
import WishlistEvent from '../models/WishlistEvent.ts';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { DAY_MS } from '../utils/days.ts';
import { loadCategoryTree, subtree, type CategoryNode, type CategoryTree } from './categoryTree.ts';
import { escapeRegex } from './productListing.ts';
import { bucketIndex, changeOf, mine, PAID_ON, paidMatch, periodOf, periodSwitch, type Window } from './sellerAnalytics.ts';

// Product Discovery Analytics (docs/PRODUCT_DISCOVERY_ANALYTICS.md): failed searches, most viewed and most wishlisted
// products, counted in MongoDB from the event logs (SearchEvent, ProductView, WishlistEvent), the wishlists and the
// orders. Only groups and per-product rows (a shop's own catalogue) come back to the app, never the events themselves.
//
// Whose figures: always one shop, from the access token. Views and wishlist events belong to the shop the product
// belonged to at the time. Failed searches are everyone's searches, so a shop only sees those related to it: whose words
// find its own products (whatever the filters did), filtered by or about one of its categories (or the category right
// above one), or filtered by or naming one of its brands.
// Platform-wide search figures are for admins only (scope 'platform').

type Id = mongoose.Types.ObjectId;

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 1000) / 10 : null);
const PERIODS = (w: Window) => ({ $gte: w.prevStart, $lt: w.end });
const limitedBy = (w: Window, days: number, now = Date.now()) => w.start.getTime() < now - days * DAY_MS;
const pages = (total: number, limit: number) => Math.max(1, Math.ceil(total / limit));

// ---------- The shop's products ----------

interface ProductMeta {
  _id: Id;
  title: string;
  image?: string;
  slug?: string;
  stock?: number;
  brand?: string;
  tags?: string[];
  categoryId?: Id | null;
  isActive?: boolean;
  status?: string;
  visibility?: string;
}

const shopProducts = async (me: Id) =>
  (await Product.find({ seller: me }).select('title image slug stock brand tags categoryId isActive status visibility').lean()) as unknown as ProductMeta[];

const pathOf = (tree: CategoryTree, id?: Id | string | null) => {
  const node = id ? tree.byId.get(String(id)) : undefined;
  return node ? [...node.ancestors, node].map((n) => n.name).join(' › ') : null;
};

const isListed = (p: ProductMeta) => p.isActive !== false && p.status !== 'draft' && p.status !== 'archived' && p.visibility !== 'unlisted';

/** The categories of these products, and every category above them. */
const categoryOptions = (tree: CategoryTree, products: ProductMeta[]): FilterCategory[] => {
  const ids = new Set<string>();
  for (const p of products) {
    const node = p.categoryId ? tree.byId.get(String(p.categoryId)) : undefined;
    for (const n of node ? [...node.ancestors, node] : []) ids.add(n.id);
  }
  return [...ids].map((id) => ({ id, name: pathOf(tree, id)! })).sort((a, b) => a.name.localeCompare(b.name));
};

const productOptions = (products: ProductMeta[]): FilterProduct[] =>
  products.map((p) => ({ id: String(p._id), title: p.title })).sort((a, b) => a.title.localeCompare(b.title));

export interface ProductScope {
  product?: string;
  category?: string;
}

/** The shop's products a filter keeps; null: all of them. A product id is only kept when it is the shop's. */
const scopeOf = (tree: CategoryTree, products: ProductMeta[], { product, category }: ProductScope): Id[] | null => {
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

/** How a table shows a product; `meta` missing: it is no longer the shop's. */
const productOf = (tree: CategoryTree, id: Id, meta: ProductMeta | undefined, fallback?: { title?: string; image?: string }): BeforeJson<DiscoveryProduct> => ({
  productId: String(id),
  title: meta?.title ?? fallback?.title ?? 'Product no longer in your shop',
  image: meta?.image ?? fallback?.image ?? '',
  slug: meta?.slug ?? null,
  category: meta ? pathOf(tree, meta.categoryId) : null,
  stock: meta ? (meta.stock ?? 0) : null,
  listed: meta ? isListed(meta) : false,
});

// ---------- Sales and wishlists of products ----------

/** Units paid for in the period (cancelled and returned ones left out), per product. */
const unitsSoldOf = async (me: Id, w: Window, ids: Id[]) => {
  if (!ids.length) return new Map<string, number>();
  const rows = await Order.aggregate<{ _id: Id; units: number }>([
    { $match: { ...paidMatch(me, w), 'items.product': { $in: ids } } },
    { $project: { paidOn: PAID_ON, items: 1, part: { $first: mine(me, '$fulfillments') } } },
    { $match: { paidOn: { $gte: w.start, $lt: w.end }, 'part.status': { $ne: 'cancelled' } } },
    { $unwind: '$items' },
    { $match: { 'items.seller': me, 'items.product': { $in: ids } } },
    { $group: { _id: '$items.product', units: { $sum: { $max: [0, unitsLeft('$items')] } } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.units]));
};

/** How many wishlists each product is in right now. */
const activeEntriesOf = async (ids: Id[]) => {
  if (!ids.length) return new Map<string, number>();
  const rows = await Wishlist.aggregate<{ _id: Id; n: number }>([
    { $match: { 'items.productId': { $in: ids } } },
    { $unwind: '$items' },
    { $match: { 'items.productId': { $in: ids } } },
    { $group: { _id: '$items.productId', n: { $sum: 1 } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r.n]));
};

/** A product's figures in the order chosen; equal ones by title, so pages never repeat a row. */
const byValue = <T extends { title: string }>(rows: T[], value: (r: T) => number | null, direction: 1 | -1 = -1) =>
  rows.sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x !== y) {
      if (x === null) return 1;
      if (y === null) return -1;
      return direction * (x - y);
    }
    return a.title.localeCompare(b.title);
  });

/** Growth to sort by: a product new in the period (null growth) first, ahead of every percentage. */
const growthKey = (cur: number, prev: number) => (prev > 0 ? (cur - prev) / prev : cur > 0 ? 1e9 + cur : 0);

const insight = (i: DiscoveryInsight) => i;

// =====================================================================================================================
// Failed searches
// =====================================================================================================================

export interface SearchFilters {
  sort: FailedSearchSort;
  category?: string;
  q?: string;
  device?: DiscoveryDevice;
  page: number;
  limit: number;
}

/** Searches a shop may see: naming its products, or related to its categories or brands. */
const shopRelevance = (me: Id, tree: CategoryTree, products: ProductMeta[]) => {
  const categories = new Set<string>();
  for (const p of products) {
    const node = p.categoryId ? tree.byId.get(String(p.categoryId)) : undefined;
    if (!node) continue;
    for (const n of subtree(node)) categories.add(n.id);
    // The category right above: a search filtered by "Phones & Tablets" is related to a shop selling "Phones".
    const parent = node.ancestors.at(-1);
    if (parent) categories.add(parent.id);
  }
  const brands = [...new Set(products.map((p) => (p.brand ?? '').trim().toLowerCase()).filter((b) => b.length >= 2))].slice(0, 50);
  const named = brands.filter((b) => b.length >= 3);
  // Its own products, named by the search (whatever the filters did).
  const or: Record<string, unknown>[] = [{ sellers: me }];
  if (categories.size) or.push({ category: { $in: [...categories].map((id) => new mongoose.Types.ObjectId(id)) } });
  if (brands.length) or.push({ brands: { $in: brands } });
  if (named.length) or.push({ normalizedQuery: { $regex: `(^|[^\\p{L}\\p{N}])(${named.map(escapeRegex).join('|')})($|[^\\p{L}\\p{N}])` } });
  return { $or: or };
};

interface SearchGroupRow {
  _id: string;
  frequency: number;
  previousFrequency: number;
  uniqueSearchers: number;
  lastSearchedAt: Date;
  categories: (Id | null)[];
  growthKey: number;
}

/** Up to 3 products sharing a word with the search: the shop's own, or for admins any listed one. */
const suggestionsFor = async (query: string, seller: Id | null): Promise<FilterProduct[]> => {
  const words = query.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3).slice(0, 6);
  if (!words.length) return [];
  const re = new RegExp(`(^|[^\\p{L}\\p{N}])(${words.map(escapeRegex).join('|')})`, 'iu');
  const found = await Product.find({ ...(seller ? { seller, ...LIVE } : LISTED), $or: [{ title: re }, { brand: re }, { tags: re }] })
    .select('title')
    .sort({ sold: -1 })
    .limit(3)
    .lean();
  return found.map((p) => ({ id: String(p._id), title: p.title as string }));
};

export const failedSearchesOf = async (scope: { seller: Id } | 'platform', w: Window, f: SearchFilters): Promise<BeforeJson<FailedSearchAnalytics>> => {
  const tree = await loadCategoryTree();
  const seller = scope === 'platform' ? null : scope.seller;
  const products = seller ? await shopProducts(seller).then((list) => list.filter((p) => p.isActive !== false && p.status !== 'archived')) : [];
  const match: Record<string, unknown> = { at: PERIODS(w) };
  const and: Record<string, unknown>[] = [];
  if (seller) and.push(shopRelevance(seller, tree, products));
  if (f.category) {
    const node = tree.byId.get(f.category);
    match.category = { $in: node ? subtree(node).map((n) => n._id) : [] };
  }
  if (f.q) match.normalizedQuery = { $regex: escapeRegex(f.q.normalize('NFKC').toLowerCase()) };
  if (f.device) match.platform = f.device;
  if (and.length) match.$and = and;

  const period = { $addFields: { period: periodSwitch(w, '$at') } } as const;
  const sortStage: Record<FailedSearchSort, Record<string, 1 | -1>> = {
    frequent: { frequency: -1, lastSearchedAt: -1, _id: 1 },
    recent: { lastSearchedAt: -1, frequency: -1, _id: 1 },
    growth: { growthKey: -1, frequency: -1, _id: 1 },
  };

  const inPeriods = [{ $match: match }, period, { $match: { period: { $ne: 'none' } } }];
  // Two aggregations: a $facet can't hold another one.
  const [[result], [groups]] = await Promise.all([
    SearchEvent.aggregate<{ totals: { _id: { period: string; status: string }; n: number }[]; trend: { _id: { b: number; status: string }; n: number }[] }>([
      ...inPeriods,
      {
        $facet: {
          totals: [{ $group: { _id: { period: '$period', status: '$status' }, n: { $sum: 1 } } }],
          trend: [{ $match: { period: 'cur' } }, { $group: { _id: { b: bucketIndex(w, '$at'), status: '$status' }, n: { $sum: 1 } } }],
        },
      },
    ]),
    SearchEvent.aggregate<{ total: { n: number }[]; page: SearchGroupRow[]; top: SearchGroupRow[] }>([
      ...inPeriods,
      { $match: { status: 'failed' } },
      // One row per search and searcher first, so counting different searchers needs no big lists.
      {
        $group: {
          _id: { q: '$normalizedQuery', s: '$searcher' },
          cur: { $sum: { $cond: [{ $eq: ['$period', 'cur'] }, 1, 0] } },
          prev: { $sum: { $cond: [{ $eq: ['$period', 'prev'] }, 1, 0] } },
          last: { $max: { $cond: [{ $eq: ['$period', 'cur'] }, '$at', null] } },
          categories: { $addToSet: '$category' },
        },
      },
      {
        $group: {
          _id: '$_id.q',
          frequency: { $sum: '$cur' },
          previousFrequency: { $sum: '$prev' },
          uniqueSearchers: { $sum: { $cond: [{ $gt: ['$cur', 0] }, 1, 0] } },
          lastSearchedAt: { $max: '$last' },
          categories: { $push: '$categories' },
        },
      },
      { $match: { frequency: { $gt: 0 } } },
      {
        $addFields: {
          categories: { $reduce: { input: '$categories', initialValue: [], in: { $setUnion: ['$$value', '$$this'] } } },
          growthKey: {
            $cond: [
              { $gt: ['$previousFrequency', 0] },
              { $divide: [{ $subtract: ['$frequency', '$previousFrequency'] }, '$previousFrequency'] },
              { $add: [1e9, '$frequency'] },
            ],
          },
        },
      },
      {
        $facet: {
          total: [{ $count: 'n' }],
          page: [{ $sort: sortStage[f.sort] }, { $skip: (f.page - 1) * f.limit }, { $limit: f.limit }],
          top: [{ $sort: sortStage.frequent }, { $limit: 5 }],
        },
      },
    ]),
  ]);

  const count = (period: string, status?: string) => result.totals.filter((t) => t._id.period === period && (!status || t._id.status === status)).reduce((n, t) => n + t.n, 0);
  const searches = count('cur');
  const failed = count('cur', 'failed');
  const previousSearches = count('prev');
  const previousFailed = count('prev', 'failed');
  const total = groups.total[0]?.n ?? 0;

  // Each row's own trend: one more aggregation, for the rows of this page only.
  const pageQueries = groups.page.map((r) => r._id);
  const rowTrend = pageQueries.length
    ? await SearchEvent.aggregate<{ _id: { q: string; b: number }; n: number }>([
        { $match: { ...match, at: { $gte: w.start, $lt: w.end }, status: 'failed', normalizedQuery: { $in: pageQueries } } },
        { $group: { _id: { q: '$normalizedQuery', b: bucketIndex(w, '$at') }, n: { $sum: 1 } } },
      ])
    : [];
  const suggestions = await Promise.all(groups.page.map((r) => suggestionsFor(r._id, seller)));

  const categoryName = (ids: (Id | null)[]) => {
    const known = ids.filter((id): id is Id => Boolean(id) && tree.byId.has(String(id)));
    // The most specific one.
    const node = known.map((id) => tree.byId.get(String(id))!).sort((a, b) => b.level - a.level)[0];
    return node ? pathOf(tree, node.id) : null;
  };

  const rows: BeforeJson<FailedSearchRow>[] = groups.page.map((r, i) => ({
    query: r._id,
    frequency: r.frequency,
    previousFrequency: r.previousFrequency,
    growth: changeOf(r.frequency, r.previousFrequency),
    uniqueSearchers: r.uniqueSearchers,
    lastSearchedAt: r.lastSearchedAt,
    category: categoryName(r.categories),
    trend: w.buckets.map((_, b) => rowTrend.find((t) => t._id.q === r._id && t._id.b === b)?.n ?? 0),
    suggestions: suggestions[i],
  }));

  const top = groups.top[0];
  const failedRate = pct(failed, searches);
  const insights: DiscoveryInsight[] = [];
  const who = seller ? 'related to your shop' : 'on ShopSphere';
  if (searches > 0 && failed === 0) {
    insights.push(insight({ kind: 'no-failed', tone: 'good', title: 'Every search found products', detail: `All ${searches} counted searches ${who} in this period found at least one product.` }));
  }
  if (failedRate !== null && failed >= 3 && failedRate >= 20) {
    insights.push(
      insight({ kind: 'high-failed-rate', tone: 'warning', title: `${failedRate}% of searches found nothing`, detail: `${failed} of ${searches} counted searches ${who} returned no products with the filters used.` }),
    );
  }
  if (top) {
    const tips = await suggestionsFor(top._id, seller);
    insights.push(
      insight({
        kind: 'most-frequent',
        tone: 'info',
        query: top._id,
        title: `“${top._id}” is the most frequent failed search`,
        detail:
          `Searched ${top.frequency} ${top.frequency === 1 ? 'time' : 'times'} by ${top.uniqueSearchers} ${top.uniqueSearchers === 1 ? 'searcher' : 'searchers'} without results. ` +
          (tips.length
            ? `${seller ? 'Your' : 'Listed'} products with similar words: ${tips.map((t) => t.title).join(', ')}. Their names, tags or categories may not match what shoppers type.`
            : seller
              ? 'None of your products share a word with it. If you sell it, check the product name, brand and tags.'
              : 'No listed product shares a word with it.'),
      }),
    );
  }
  const rising = groups.top.filter((r) => r.previousFrequency > 0 && r.frequency >= 3 && (r.frequency - r.previousFrequency) / r.previousFrequency >= 0.5);
  for (const r of rising.slice(0, 2)) {
    insights.push(
      insight({
        kind: 'rising',
        tone: 'warning',
        query: r._id,
        title: `Failed searches for “${r._id}” are rising`,
        detail: `${r.frequency} this period against ${r.previousFrequency} in the period before (${changeOf(r.frequency, r.previousFrequency)}%).`,
      }),
    );
  }

  return {
    period: periodOf(w),
    scope: (seller ? 'shop' : 'platform') satisfies SearchScope,
    retentionDays: searchEventDays(),
    limitedByRetention: limitedBy(w, searchEventDays()),
    totals: {
      searches,
      failed,
      failedRate,
      uniqueFailedQueries: total,
      previousSearches,
      previousFailed,
      previousFailedRate: pct(previousFailed, previousSearches),
      searchesChange: changeOf(searches, previousSearches),
      failedChange: changeOf(failed, previousFailed),
    },
    mostFrequent: top ? { query: top._id, frequency: top.frequency } : null,
    unit: w.unit,
    trend: w.buckets.map((b, i) => {
      const n = (status?: string) => result.trend.filter((t) => t._id.b === i && (!status || t._id.status === status)).reduce((s, t) => s + t.n, 0);
      return { start: b.start, end: b.end, searches: n(), failed: n('failed') };
    }),
    rows,
    total,
    page: f.page,
    limit: f.limit,
    pages: pages(total, f.limit),
    insights,
    categories: seller
      ? categoryOptions(tree, products)
      : tree.all.filter((n: CategoryNode) => n.visible).map((n) => ({ id: n.id, name: pathOf(tree, n.id)! })).sort((a, b) => a.name.localeCompare(b.name)),
  };
};

// =====================================================================================================================
// Product views
// =====================================================================================================================

export interface ViewFilters extends ProductScope {
  sort: ProductViewSort;
  device?: DiscoveryDevice;
  source?: ProductViewSource;
  page: number;
  limit: number;
}

/** Signed-in viewers of each product in the period, and of them those who paid for it within the window after viewing. */
const conversionsOf = async (me: Id, w: Window, ids: Id[]) => {
  if (!ids.length) return new Map<string, { viewers: number; buyers: number }>();
  const windowMs = attributionDays() * DAY_MS;
  const rows = await ProductInteraction.aggregate<{ _id: Id; viewers: number; buyers: number }>([
    { $match: { product: { $in: ids }, type: 'view', at: { $gte: w.start, $lt: w.end } } },
    { $group: { _id: { p: '$product', u: '$user' }, first: { $min: '$at' } } },
    {
      $lookup: {
        from: Order.collection.name,
        let: { u: '$_id.u', p: '$_id.p', from: '$first', to: { $add: ['$first', windowMs] } },
        pipeline: [
          { $match: { $expr: { $eq: ['$user', '$$u'] }, paymentStatus: { $in: ['paid', 'refunded'] } } },
          { $match: { $expr: { $and: [{ $gte: ['$createdAt', '$$from'] }, { $lt: ['$createdAt', '$$to'] }] } } },
          {
            $match: {
              $expr: {
                $gt: [
                  {
                    $size: {
                      $filter: {
                        input: '$items',
                        cond: {
                          $and: [
                            { $eq: ['$$this.product', '$$p'] },
                            { $eq: ['$$this.seller', me] },
                            { $gt: [{ $subtract: ['$$this.quantity', { $ifNull: ['$$this.cancelledQuantity', 0] }] }, 0] },
                          ],
                        },
                      },
                    },
                  },
                  0,
                ],
              },
            },
          },
          { $limit: 1 },
          { $project: { _id: 1 } },
        ],
        as: 'bought',
      },
    },
    { $group: { _id: '$_id.p', viewers: { $sum: 1 }, buyers: { $sum: { $cond: [{ $gt: [{ $size: '$bought' }, 0] }, 1, 0] } } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), { viewers: r.viewers, buyers: r.buyers }]));
};

const estimate = (c: { viewers: number; buyers: number } | undefined): ConversionEstimate => {
  const viewers = c?.viewers ?? 0;
  const buyers = c?.buyers ?? 0;
  return { rate: pct(buyers, viewers), buyers, viewers, reliable: viewers >= minConversionSample() };
};

interface ViewProductRow {
  _id: Id;
  views: number;
  uniqueViews: number;
  previousViews: number;
}

export const productViewsOf = async (me: Id, w: Window, f: ViewFilters): Promise<BeforeJson<ProductViewAnalytics>> => {
  const [tree, products] = await Promise.all([loadCategoryTree(), shopProducts(me)]);
  const byId = new Map(products.map((p) => [String(p._id), p]));
  const scope = scopeOf(tree, products, f);
  const match: Record<string, unknown> = { seller: me, at: PERIODS(w) };
  if (scope) match.product = { $in: scope };
  if (f.device) match.device = f.device;
  if (f.source) match.source = f.source;

  const [result] = await ProductView.aggregate<{
    totals: { _id: string; views: number; uniqueViews: number }[];
    trend: { _id: number; views: number; uniqueViews: number }[];
    products: ViewProductRow[];
    categories: { _id: Id | null; views: number; uniqueViews: number }[];
    sources: { _id: ProductViewSource; views: number }[];
    devices: { _id: DiscoveryDevice; views: number }[];
  }>([
    { $match: match },
    { $addFields: { period: periodSwitch(w, '$at') } },
    { $match: { period: { $ne: 'none' } } },
    {
      $facet: {
        totals: [
          { $group: { _id: { period: '$period', v: '$viewer' }, n: { $sum: 1 } } },
          { $group: { _id: '$_id.period', views: { $sum: '$n' }, uniqueViews: { $sum: 1 } } },
        ],
        trend: [
          { $match: { period: 'cur' } },
          { $group: { _id: { b: bucketIndex(w, '$at'), v: '$viewer' }, n: { $sum: 1 } } },
          { $group: { _id: '$_id.b', views: { $sum: '$n' }, uniqueViews: { $sum: 1 } } },
        ],
        products: [
          { $group: { _id: { p: '$product', v: '$viewer' }, cur: { $sum: { $cond: [{ $eq: ['$period', 'cur'] }, 1, 0] } }, prev: { $sum: { $cond: [{ $eq: ['$period', 'prev'] }, 1, 0] } } } },
          { $group: { _id: '$_id.p', views: { $sum: '$cur' }, uniqueViews: { $sum: { $cond: [{ $gt: ['$cur', 0] }, 1, 0] } }, previousViews: { $sum: '$prev' } } },
        ],
        categories: [
          { $match: { period: 'cur' } },
          { $group: { _id: { p: '$product', v: '$viewer' }, n: { $sum: 1 } } },
          { $lookup: { from: Product.collection.name, localField: '_id.p', foreignField: '_id', pipeline: [{ $project: { categoryId: 1 } }], as: 'p' } },
          { $group: { _id: { c: { $first: '$p.categoryId' }, v: '$_id.v' }, n: { $sum: '$n' } } },
          { $group: { _id: '$_id.c', views: { $sum: '$n' }, uniqueViews: { $sum: 1 } } },
        ],
        sources: [{ $match: { period: 'cur' } }, { $group: { _id: '$source', views: { $sum: 1 } } }],
        devices: [{ $match: { period: 'cur' } }, { $group: { _id: '$device', views: { $sum: 1 } } }],
      },
    },
  ]);

  const viewed = result.products.filter((r) => r.views > 0);
  const ids = viewed.map((r) => r._id);
  // Products no longer the shop's: the title they had is read once, for the rows only.
  const gone = ids.filter((id) => !byId.has(String(id)));
  const goneMeta = gone.length ? new Map((await Product.find({ _id: { $in: gone } }).select('title image').lean()).map((p) => [String(p._id), p as { title?: string; image?: string }])) : new Map();
  const [units, active, conversions] = await Promise.all([unitsSoldOf(me, w, ids), activeEntriesOf(ids), conversionsOf(me, w, ids)]);

  const all: BeforeJson<ProductViewRow>[] = viewed.map((r) => ({
    ...productOf(tree, r._id, byId.get(String(r._id)), goneMeta.get(String(r._id))),
    views: r.views,
    uniqueViews: r.uniqueViews,
    previousViews: r.previousViews,
    growth: changeOf(r.views, r.previousViews),
    wishlistActive: active.get(String(r._id)) ?? 0,
    unitsSold: units.get(String(r._id)) ?? 0,
    conversion: estimate(conversions.get(String(r._id))),
  }));
  const sortValue: Record<ProductViewSort, (r: BeforeJson<ProductViewRow>) => number | null> = {
    views: (r) => r.views,
    unique: (r) => r.uniqueViews,
    growth: (r) => growthKey(r.views, r.previousViews),
    conversion: (r) => r.conversion.rate,
    wishlist: (r) => r.wishlistActive,
  };
  byValue(all, sortValue[f.sort]);
  const byViews = [...all].sort((a, b) => b.views - a.views || a.title.localeCompare(b.title));

  const cur = result.totals.find((t) => t._id === 'cur');
  const prev = result.totals.find((t) => t._id === 'prev');
  const pairs = [...conversions.values()].reduce((s, c) => ({ viewers: s.viewers + c.viewers, buyers: s.buyers + c.buyers }), { viewers: 0, buyers: 0 });

  // ---- Insights, from the period's own rows ----
  const insights: DiscoveryInsight[] = [];
  const top = byViews[0];
  if (top) {
    insights.push(
      insight({ kind: 'most-viewed', tone: 'info', productId: top.productId, title: `${top.title} was viewed the most`, detail: `${top.views} views by ${top.uniqueViews} different visitors in this period.` }),
    );
  }
  const MANY_VIEWS = Math.max(10, Math.round((byViews[Math.floor(byViews.length / 4)]?.views ?? 0) * 0.8));
  const noSales = byViews.filter((r) => r.views >= MANY_VIEWS && r.unitsSold === 0).slice(0, 2);
  for (const r of noSales) {
    insights.push(
      insight({
        kind: 'views-no-sales',
        tone: 'warning',
        productId: r.productId,
        title: `${r.title}: views but no sales`,
        detail: `${r.views} views and no units paid for in this period. Worth checking its price, photos, description and delivery details.`,
      }),
    );
  }
  const lowSales = byViews.filter((r) => r.views >= MANY_VIEWS && r.unitsSold > 0 && r.conversion.rate !== null && r.conversion.reliable && r.conversion.rate < 2).slice(0, 1);
  for (const r of lowSales) {
    insights.push(
      insight({
        kind: 'high-views-low-sales',
        tone: 'warning',
        productId: r.productId,
        title: `${r.title}: many views, few purchases`,
        detail: `About ${r.conversion.rate}% of signed-in viewers bought it within ${attributionDays()} days (estimate). A low rate shows interest that doesn't end in a purchase, not its cause.`,
      }),
    );
  }
  const rising = byViews.filter((r) => r.previousViews > 0 && r.views >= 10 && (r.views - r.previousViews) / r.previousViews >= 0.5).slice(0, 2);
  for (const r of rising) {
    insights.push(
      insight({ kind: 'rising-views', tone: 'good', productId: r.productId, title: `Views of ${r.title} are rising`, detail: `${r.views} views against ${r.previousViews} in the period before (+${changeOf(r.views, r.previousViews)}%).` }),
    );
  }
  const loved = byViews.slice(0, 10).filter((r) => r.wishlistActive >= 5).slice(0, 1);
  for (const r of loved) {
    insights.push(
      insight({
        kind: 'views-and-wishlists',
        tone: 'good',
        productId: r.productId,
        title: `${r.title} is viewed and saved a lot`,
        detail: `${r.views} views, and in ${r.wishlistActive} wishlists right now.${r.stock !== null && r.stock <= 5 ? ` Only ${r.stock} left in stock.` : ''}`,
      }),
    );
  }

  const total = all.length;
  return {
    period: periodOf(w),
    retentionDays: productViewDays(),
    limitedByRetention: limitedBy(w, productViewDays()),
    totals: {
      views: cur?.views ?? 0,
      uniqueViews: cur?.uniqueViews ?? 0,
      previousViews: prev?.views ?? 0,
      previousUniqueViews: prev?.uniqueViews ?? 0,
      viewsChange: changeOf(cur?.views ?? 0, prev?.views ?? 0),
      uniqueChange: changeOf(cur?.uniqueViews ?? 0, prev?.uniqueViews ?? 0),
      productsViewed: total,
      conversion: estimate(pairs),
    },
    unit: w.unit,
    trend: w.buckets.map((b, i) => {
      const t = result.trend.find((x) => x._id === i);
      return { start: b.start, end: b.end, views: t?.views ?? 0, uniqueViews: t?.uniqueViews ?? 0 };
    }),
    byCategory: result.categories
      .map((c) => ({ category: pathOf(tree, c._id) ?? 'No category', views: c.views, uniqueViews: c.uniqueViews }))
      .sort((a, b) => b.views - a.views || a.category.localeCompare(b.category)),
    bySource: result.sources.map((s) => ({ source: s._id, views: s.views })).sort((a, b) => b.views - a.views),
    byDevice: result.devices.map((d) => ({ device: d._id, views: d.views })).sort((a, b) => b.views - a.views),
    rows: all.slice((f.page - 1) * f.limit, f.page * f.limit),
    total,
    page: f.page,
    limit: f.limit,
    pages: pages(total, f.limit),
    insights,
    settings: { sessionMinutes: viewSessionMinutes(), attributionDays: attributionDays(), minConversionSample: minConversionSample() },
    categories: categoryOptions(tree, products),
    products: productOptions(products),
  };
};

// =====================================================================================================================
// Wishlists
// =====================================================================================================================

export interface WishlistFilters extends ProductScope {
  sort: WishlistAnalyticsSort;
  page: number;
  limit: number;
}

/** Below this many in stock, a much-wished product is flagged. */
const LOW_STOCK = 5;

export const wishlistsOf = async (me: Id, w: Window, f: WishlistFilters): Promise<BeforeJson<WishlistAnalytics>> => {
  const [tree, products] = await Promise.all([loadCategoryTree(), shopProducts(me)]);
  const byId = new Map(products.map((p) => [String(p._id), p]));
  const scope = scopeOf(tree, products, f);
  const match: Record<string, unknown> = { seller: me, at: PERIODS(w) };
  if (scope) match.product = { $in: scope };

  const [[result], active, first] = await Promise.all([
    WishlistEvent.aggregate<{
      totals: { _id: { period: string; type: string }; n: number }[];
      customers: { n: number }[];
      trend: { _id: { b: number; type: string }; n: number }[];
      products: { _id: Id; additions: number; removals: number; previousAdditions: number; uniqueCustomers: number }[];
    }>([
      { $match: match },
      { $addFields: { period: periodSwitch(w, '$at') } },
      { $match: { period: { $ne: 'none' } } },
      {
        $facet: {
          totals: [{ $group: { _id: { period: '$period', type: '$type' }, n: { $sum: 1 } } }],
          customers: [{ $match: { period: 'cur', type: 'add' } }, { $group: { _id: '$customer' } }, { $count: 'n' }],
          trend: [{ $match: { period: 'cur' } }, { $group: { _id: { b: bucketIndex(w, '$at'), type: '$type' }, n: { $sum: 1 } } }],
          products: [
            {
              $group: {
                _id: { p: '$product', c: '$customer' },
                additions: { $sum: { $cond: [{ $and: [{ $eq: ['$period', 'cur'] }, { $eq: ['$type', 'add'] }] }, 1, 0] } },
                removals: { $sum: { $cond: [{ $and: [{ $eq: ['$period', 'cur'] }, { $eq: ['$type', 'remove'] }] }, 1, 0] } },
                previousAdditions: { $sum: { $cond: [{ $and: [{ $eq: ['$period', 'prev'] }, { $eq: ['$type', 'add'] }] }, 1, 0] } },
              },
            },
            {
              $group: {
                _id: '$_id.p',
                additions: { $sum: '$additions' },
                removals: { $sum: '$removals' },
                previousAdditions: { $sum: '$previousAdditions' },
                uniqueCustomers: { $sum: { $cond: [{ $gt: ['$additions', 0] }, 1, 0] } },
              },
            },
          ],
        },
      },
    ]),
    // What is in the wishlists right now: all of the shop's products (in the filter), whenever they were added.
    activeEntriesOf(scope ?? products.map((p) => p._id)),
    WishlistEvent.findOne().sort({ at: 1 }).select('at').lean(),
  ]);

  const events = new Map(result.products.map((r) => [String(r._id), r]));
  const ids = [...new Set([...events.keys(), ...[...active.entries()].filter(([, n]) => n > 0).map(([id]) => id)])];
  const relevant = ids.filter((id) => {
    const e = events.get(id);
    return (active.get(id) ?? 0) > 0 || (e && (e.additions > 0 || e.removals > 0));
  });
  const oids = relevant.map((id) => new mongoose.Types.ObjectId(id));
  const gone = oids.filter((id) => !byId.has(String(id)));
  const goneMeta = gone.length ? new Map((await Product.find({ _id: { $in: gone } }).select('title image').lean()).map((p) => [String(p._id), p as { title?: string; image?: string }])) : new Map();
  const units = await unitsSoldOf(me, w, oids);

  const all: BeforeJson<WishlistRow>[] = oids.map((id) => {
    const e = events.get(String(id));
    return {
      ...productOf(tree, id, byId.get(String(id)), goneMeta.get(String(id))),
      activeEntries: byId.has(String(id)) ? (active.get(String(id)) ?? 0) : 0,
      additions: e?.additions ?? 0,
      removals: e?.removals ?? 0,
      uniqueCustomers: e?.uniqueCustomers ?? 0,
      previousAdditions: e?.previousAdditions ?? 0,
      growth: changeOf(e?.additions ?? 0, e?.previousAdditions ?? 0),
      unitsSold: units.get(String(id)) ?? 0,
    };
  });
  const sortValue: Record<WishlistAnalyticsSort, [(r: BeforeJson<WishlistRow>) => number | null, 1 | -1]> = {
    active: [(r) => r.activeEntries, -1],
    growth: [(r) => growthKey(r.additions, r.previousAdditions), -1],
    additions: [(r) => r.additions, -1],
    sales: [(r) => r.unitsSold, -1],
    stock: [(r) => r.stock, 1],
  };
  byValue(all, ...sortValue[f.sort]);

  const count = (period: string, type: string) => result.totals.find((t) => t._id.period === period && t._id.type === type)?.n ?? 0;
  const additions = count('cur', 'add');
  const previousAdditions = count('prev', 'add');
  const activeEntries = all.reduce((n, r) => n + r.activeEntries, 0);
  const byActive = [...all].filter((r) => r.activeEntries > 0).sort((a, b) => b.activeEntries - a.activeEntries || a.title.localeCompare(b.title));
  const mostWished = byActive[0];

  // ---- Insights ----
  const insights: DiscoveryInsight[] = [];
  const mostAdded = [...all].sort((a, b) => b.additions - a.additions)[0];
  if (mostAdded && mostAdded.additions > 0) {
    insights.push(
      insight({
        kind: 'most-added',
        tone: 'info',
        productId: mostAdded.productId,
        title: `${mostAdded.title} was added to wishlists the most`,
        detail: `${mostAdded.additions} ${mostAdded.additions === 1 ? 'addition' : 'additions'} by ${mostAdded.uniqueCustomers} ${mostAdded.uniqueCustomers === 1 ? 'customer' : 'customers'} in this period.`,
      }),
    );
  }
  for (const r of byActive.filter((x) => x.stock === 0 && x.listed).slice(0, 2)) {
    insights.push(
      insight({ kind: 'wished-out-of-stock', tone: 'warning', productId: r.productId, title: `${r.title} is wished for but out of stock`, detail: `In ${r.activeEntries} wishlists right now, with none left to sell.` }),
    );
  }
  for (const r of byActive.filter((x) => x.activeEntries >= 3 && x.stock !== null && x.stock > 0 && x.stock <= LOW_STOCK).slice(0, 2)) {
    insights.push(
      insight({ kind: 'wished-low-stock', tone: 'warning', productId: r.productId, title: `${r.title}: wished for, stock running low`, detail: `In ${r.activeEntries} wishlists, only ${r.stock} left in stock.` }),
    );
  }
  for (const r of byActive.filter((x) => x.activeEntries >= 5 && x.unitsSold === 0).slice(0, 1)) {
    insights.push(
      insight({
        kind: 'wished-no-sales',
        tone: 'warning',
        productId: r.productId,
        title: `${r.title}: saved often, not bought`,
        detail: `In ${r.activeEntries} wishlists, and no units paid for in this period. Customers are interested; the reason they wait isn't known.`,
      }),
    );
  }
  for (const r of all.filter((x) => x.previousAdditions > 0 && x.additions >= 3 && (x.additions - x.previousAdditions) / x.previousAdditions >= 0.5).slice(0, 2)) {
    insights.push(
      insight({ kind: 'rising-demand', tone: 'good', productId: r.productId, title: `More customers are saving ${r.title}`, detail: `${r.additions} additions against ${r.previousAdditions} in the period before.` }),
    );
  }

  const categories = new Map<string, { additions: number; removals: number; activeEntries: number }>();
  for (const r of all) {
    const key = r.category ?? 'No category';
    const c = categories.get(key) ?? { additions: 0, removals: 0, activeEntries: 0 };
    c.additions += r.additions;
    c.removals += r.removals;
    c.activeEntries += r.activeEntries;
    categories.set(key, c);
  }

  const total = all.length;
  return {
    period: periodOf(w),
    retentionDays: wishlistEventDays(),
    limitedByRetention: limitedBy(w, wishlistEventDays()),
    totals: {
      additions,
      removals: count('cur', 'remove'),
      uniqueCustomers: result.customers[0]?.n ?? 0,
      activeEntries,
      productsWishlisted: byActive.length,
      previousAdditions,
      additionsChange: changeOf(additions, previousAdditions),
    },
    mostWishlisted: mostWished ? { productId: mostWished.productId, title: mostWished.title, activeEntries: mostWished.activeEntries } : null,
    trackingSince: first?.at ?? null,
    unit: w.unit,
    trend: w.buckets.map((b, i) => ({
      start: b.start,
      end: b.end,
      additions: result.trend.find((t) => t._id.b === i && t._id.type === 'add')?.n ?? 0,
      removals: result.trend.find((t) => t._id.b === i && t._id.type === 'remove')?.n ?? 0,
    })),
    byCategory: [...categories.entries()].map(([category, c]) => ({ category, ...c })).sort((a, b) => b.activeEntries - a.activeEntries || b.additions - a.additions),
    rows: all.slice((f.page - 1) * f.limit, f.page * f.limit),
    total,
    page: f.page,
    limit: f.limit,
    pages: pages(total, f.limit),
    insights,
    categories: categoryOptions(tree, products),
    products: productOptions(products),
  };
};

// =====================================================================================================================
// Overview
// =====================================================================================================================

export const discoveryOverviewOf = async (me: Id, w: Window): Promise<BeforeJson<DiscoveryOverview>> => {
  const [searches, views, wishlists] = await Promise.all([
    failedSearchesOf({ seller: me }, w, { sort: 'frequent', page: 1, limit: 5 }),
    productViewsOf(me, w, { sort: 'views', page: 1, limit: 5 }),
    wishlistsOf(me, w, { sort: 'active', page: 1, limit: 5 }),
  ]);
  // The most useful finding of each section first, then the rest, warnings before the others.
  const rank = (i: DiscoveryInsight) => (i.tone === 'warning' ? 0 : i.tone === 'info' ? 1 : 2);
  const firsts = [searches.insights[0], views.insights[0], wishlists.insights[0]].filter(Boolean) as DiscoveryInsight[];
  const rest = [...searches.insights.slice(1), ...views.insights.slice(1), ...wishlists.insights.slice(1)].sort((a, b) => rank(a) - rank(b));
  return {
    period: periodOf(w),
    searches: {
      total: searches.totals.searches,
      failed: searches.totals.failed,
      failedRate: searches.totals.failedRate,
      previousFailedRate: searches.totals.previousFailedRate,
      change: searches.totals.failedChange,
    },
    views: { total: views.totals.views, unique: views.totals.uniqueViews, previous: views.totals.previousViews, change: views.totals.viewsChange },
    wishlists: {
      activeEntries: wishlists.totals.activeEntries,
      additions: wishlists.totals.additions,
      previousAdditions: wishlists.totals.previousAdditions,
      change: wishlists.totals.additionsChange,
    },
    insights: [...firsts, ...rest].slice(0, 6),
  };
};

