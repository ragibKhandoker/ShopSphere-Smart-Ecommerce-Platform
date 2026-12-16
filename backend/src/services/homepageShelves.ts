import type { RecommendationBasis, Shelf, ShelfKey } from '@shopsphere/shared';
import mongoose, { type PipelineStage } from 'mongoose';
import Order, { unitsLeft } from '../models/Order.ts';
import Product, { LISTED } from '../models/Product.js';
import { ProductEngagement } from '../models/ProductEngagement.ts';
import ProductInteraction from '../models/ProductInteraction.ts';
import Wishlist from '../models/Wishlist.ts';
import { DAY_MS, dayOf } from '../utils/days.ts';
import { productJson } from '../utils/modelJson.ts';
import { withCampaign } from './campaignPricing.ts';
import { intFromEnv } from '../utils/otp.ts';
import { loadCategoryTree, visibleSubtree, type CategoryTree } from './categoryTree.ts';
import { activeFlashDeal, PURCHASABLE } from './productListing.ts';

// The homepage's six product shelves (docs/HOMEPAGE_SHELVES.md). Every one comes from real data:
//
//   Flash Deals    products an admin marked as a flash deal that are really below their regular price, whose
//                  deal hasn't ended, in stock and orderable. Biggest discount first, then the soonest to end.
//   New Arrivals   the shop's products, newest first.
//   Trending       a score over the last TRENDING_DAYS: views ×1, add-to-carts ×3, wishlist additions ×4,
//                  units ordered ×5. Products below TRENDING_MIN_SCORE aren't trending: no padding.
//   Best Sellers   units in delivered parts of orders over BEST_SELLER_DAYS (0: ever). Cancelled, returned and
//                  undelivered units don't count; the stored `sold` counter (which counts placed orders) isn't used.
//   Under 500 Tk   in stock and orderable, selling price (after discount) ৳500 or less, cheapest first.
//   For You        rule-based: the categories and brands of the account's own orders, wishlist, add-to-carts
//                  and views, weighted and fading with age. No machine learning. Guests and accounts without
//                  history get trending products, then the newest ones.
//
// The shared shelves are cached for HOMEPAGE_CACHE_SECONDS. For You is per account and never shared.

type Id = mongoose.Types.ObjectId;
type Filter = Record<string, unknown>;
type Sort = Record<string, 1 | -1>;

export const UNDER_PRICE = 500;
/** Engagement weights of the trending score. */
export const TRENDING_WEIGHTS = { view: 1, cart: 3, wishlist: 4, purchase: 5 } as const;
/** Weights of what a customer did, for For You. */
export const INTEREST_WEIGHTS = { purchase: 5, wishlist: 4, cart: 3, view: 1 } as const;
/** Ranked lists (trending, best sellers, For You) are kept to this many products. */
export const RANKING_MAX = 120;

export const shelfSettings = () => ({
  trendingDays: intFromEnv('TRENDING_DAYS', 7, 1, 60),
  trendingMinScore: intFromEnv('TRENDING_MIN_SCORE', 3, 1, 10_000),
  bestSellerDays: intFromEnv('BEST_SELLER_DAYS', 90, 0, 3650),
  bestSellerMinUnits: intFromEnv('BEST_SELLER_MIN_UNITS', 1, 1, 10_000),
  cacheMs: intFromEnv('HOMEPAGE_CACHE_SECONDS', 60, 0, 3600) * 1000,
});

/** What a product card needs, and nothing else (no descriptions, no cost price). */
const CARD_FIELDS =
  'title slug brand category categoryId price oldPrice rating reviews stock lowStockThreshold availability sold image isFlashSale flashSaleEndsAt isBestSeller isNewArrival isFeatured seller createdAt';

/** Can be bought now. */
const AVAILABLE = { ...LISTED, ...PURCHASABLE };

// ---------- Cache (shared shelves only) ----------

const cache = new Map<string, { at: number; value: Promise<unknown> }>();
const CACHE_MAX = 200;

/** The same result for everyone for a short while. A failure isn't kept. */
const cached = <T>(key: string, load: () => Promise<T>): Promise<T> => {
  const { cacheMs } = shelfSettings();
  if (!cacheMs) return load();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < cacheMs) return hit.value as Promise<T>;
  if (cache.size >= CACHE_MAX) cache.clear();
  const value = load();
  cache.set(key, { at: Date.now(), value });
  value.catch(() => cache.delete(key));
  return value;
};

/** For tests, and after changes an admin expects to see at once. */
export const clearHomepageCache = () => cache.clear();

// ---------- Reading products ----------

interface Page {
  page: number;
  limit: number;
}

const skipOf = ({ page, limit }: Page) => (page - 1) * limit;

/** Products by id, in the order given; ones that don't match `filter` (any more) are left out. */
const productsByIds = async (ids: Id[], filter: Filter = LISTED) => {
  if (!ids.length) return [];
  const docs = await Product.find({ _id: { $in: ids }, ...filter }).select(CARD_FIELDS);
  const byId = new Map(docs.map((d) => [String(d._id), d]));
  return ids.flatMap((id) => {
    const doc = byId.get(String(id));
    return doc ? [productJson(doc)] : [];
  });
};

/** One page of a plain database list. */
const listPage = async (filter: Filter, sort: Sort, page: Page) => {
  const [docs, total] = await Promise.all([
    Product.find(filter).select(CARD_FIELDS).sort(sort).skip(skipOf(page)).limit(page.limit),
    Product.countDocuments(filter),
  ]);
  return { products: docs.map(productJson), total };
};

/** One page of a ranked list of ids. */
const rankedPage = async (ranking: { id: Id; score: number }[], page: Page) => {
  const slice = ranking.slice(skipOf(page), skipOf(page) + page.limit);
  const products = await productsByIds(slice.map((r) => r.id));
  const scoreOf = new Map(slice.map((r) => [String(r.id), r.score]));
  return { products, total: ranking.length, scores: products.map((p) => scoreOf.get(String(p.id)) ?? 0) };
};

// ---------- Sales ----------

/**
 * Units of each product in orders since `since` (null: ever). `delivered`: only lines whose part of the
 * order was delivered; else every line still going ahead (not cancelled, not returned). Cancelled units of a
 * line and orders whose payment failed never count.
 */
export const unitsByProduct = async (since: Date | null, delivered: boolean): Promise<Map<string, number>> => {
  const pipeline: PipelineStage[] = [
    {
      $match: {
        ...(since && { createdAt: { $gte: since } }),
        paymentStatus: { $ne: 'failed' },
        // Orders from before parts existed have the status on the order only.
        ...(delivered ? { $or: [{ 'fulfillments.status': 'delivered' }, { status: 'delivered' }] } : { status: { $ne: 'cancelled' } }),
      },
    },
    { $project: { status: 1, fulfillments: { seller: 1, status: 1 }, items: { product: 1, seller: 1, quantity: 1, cancelledQuantity: 1 } } },
    { $unwind: '$items' },
    {
      // The line's own part: the one of its seller (none for ShopSphere's own products).
      $addFields: {
        part: {
          $first: {
            $filter: {
              input: { $ifNull: ['$fulfillments', []] },
              cond: { $eq: [{ $ifNull: ['$$this.seller', null] }, { $ifNull: ['$items.seller', null] }] },
            },
          },
        },
      },
    },
    { $addFields: { lineStatus: { $ifNull: ['$part.status', '$status'] } } },
    { $match: delivered ? { lineStatus: 'delivered' } : { lineStatus: { $nin: ['cancelled', 'returned'] } } },
    { $group: { _id: '$items.product', units: { $sum: unitsLeft('$items') } } },
    { $match: { units: { $gt: 0 } } },
  ];
  const rows = await Order.aggregate<{ _id: Id; units: number }>(pipeline);
  return new Map(rows.map((r) => [String(r._id), r.units]));
};

// ---------- Rankings (shared, cached) ----------

interface Ranked {
  id: Id;
  score: number;
}

/** Keeps the ranked products that `filter` still allows, best first, at most RANKING_MAX. */
const keepEligible = async (scores: Map<string, number>, filter: Filter): Promise<Ranked[]> => {
  const best = [...scores.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, RANKING_MAX * 3);
  if (!best.length) return [];
  const ids = best.map(([id]) => new mongoose.Types.ObjectId(id));
  const allowed = new Set((await Product.find({ _id: { $in: ids }, ...filter }).select('_id').lean()).map((p) => String(p._id)));
  return best.filter(([id]) => allowed.has(id)).slice(0, RANKING_MAX).map(([id, score]) => ({ id: new mongoose.Types.ObjectId(id), score }));
};

/** Trending scores of the last TRENDING_DAYS. */
export const trendingScores = async (): Promise<Map<string, number>> => {
  const { trendingDays } = shelfSettings();
  const since = new Date(Date.now() - trendingDays * DAY_MS);
  const [engagement, wishlisted, ordered] = await Promise.all([
    ProductEngagement.aggregate<{ _id: Id; views: number; carts: number }>([
      { $match: { day: { $gte: dayOf(since.getTime()) } } },
      { $group: { _id: '$product', views: { $sum: '$views' }, carts: { $sum: '$carts' } } },
    ]),
    Wishlist.aggregate<{ _id: Id; n: number }>([
      { $match: { 'items.addedAt': { $gte: since } } },
      { $unwind: '$items' },
      { $match: { 'items.addedAt': { $gte: since } } },
      { $group: { _id: '$items.productId', n: { $sum: 1 } } },
    ]),
    unitsByProduct(since, false),
  ]);
  const scores = new Map<string, number>();
  const add = (id: unknown, points: number) => points > 0 && scores.set(String(id), (scores.get(String(id)) ?? 0) + points);
  for (const e of engagement) add(e._id, e.views * TRENDING_WEIGHTS.view + e.carts * TRENDING_WEIGHTS.cart);
  for (const w of wishlisted) add(w._id, w.n * TRENDING_WEIGHTS.wishlist);
  for (const [id, units] of ordered) add(id, units * TRENDING_WEIGHTS.purchase);
  return scores;
};

const trendingRanking = () =>
  cached('ranking:trending', async () => {
    const { trendingMinScore } = shelfSettings();
    const scores = new Map([...(await trendingScores())].filter(([, s]) => s >= trendingMinScore));
    return keepEligible(scores, AVAILABLE);
  });

const bestSellerRanking = () =>
  cached('ranking:best', async () => {
    const { bestSellerDays, bestSellerMinUnits } = shelfSettings();
    const since = bestSellerDays ? new Date(Date.now() - bestSellerDays * DAY_MS) : null;
    const units = new Map([...(await unitsByProduct(since, true))].filter(([, n]) => n >= bestSellerMinUnits));
    return keepEligible(units, LISTED);
  });

// ---------- The shared shelves ----------

/** Share of the regular price taken off. */
const DISCOUNT_SHARE = {
  $cond: [{ $gt: ['$oldPrice', '$price'] }, { $divide: [{ $subtract: ['$oldPrice', '$price'] }, '$oldPrice'] }, 0],
};

const flashDealsPage = async (page: Page) => {
  const filter = { ...AVAILABLE, ...activeFlashDeal() };
  const [rows, total] = await Promise.all([
    Product.aggregate<{ _id: Id }>([
      { $match: filter },
      // Deals without an end go after the ones that end soon.
      { $project: { share: DISCOUNT_SHARE, ends: { $ifNull: ['$flashSaleEndsAt', new Date(8.64e15)] } } },
      { $sort: { share: -1, ends: 1, _id: 1 } },
      { $skip: skipOf(page) },
      { $limit: page.limit },
    ]),
    Product.countDocuments(filter),
  ]);
  return { products: await productsByIds(rows.map((r) => r._id), AVAILABLE), total };
};

type PageResult = { products: ReturnType<typeof productJson>[]; total: number; scores?: number[] };

const SHARED: Record<Exclude<ShelfKey, 'forYou'>, (page: Page) => Promise<PageResult>> = {
  flashDeals: flashDealsPage,
  newArrivals: (page) => listPage(LISTED, { createdAt: -1, _id: -1 }, page),
  trending: async (page) => rankedPage(await trendingRanking(), page),
  bestSellers: async (page) => rankedPage(await bestSellerRanking(), page),
  under500: (page) => listPage({ ...AVAILABLE, price: { $lte: UNDER_PRICE } }, { price: 1, _id: 1 }, page),
};

/** A deal that ended while the list was cached leaves it at once. */
const withoutEnded = (result: PageResult): PageResult => {
  const now = Date.now();
  const products = result.products.filter((p) => !p.flashSaleEndsAt || new Date(p.flashSaleEndsAt as unknown as string).getTime() > now);
  return { ...result, products, total: result.total - (result.products.length - products.length) };
};

const sharedShelf = async (key: Exclude<ShelfKey, 'forYou'>, page: Page) => {
  const result = await cached(`shelf:${key}:${page.page}:${page.limit}`, () => SHARED[key](page));
  return key === 'flashDeals' ? withoutEnded(result) : result;
};

// ---------- For You ----------

interface Signal {
  product: string;
  weight: number;
  at: Date;
}

/** Half as much after 30 days, a third after 60… */
const fade = (at: Date) => 1 / (1 + Math.max(0, Date.now() - at.getTime()) / (30 * DAY_MS));

/** What an account did with products, newest first. Its own data only: `userId` comes from its token. */
const signalsOf = async (userId: Id) => {
  const since = new Date(Date.now() - 365 * DAY_MS);
  const [orders, wishlist, interactions] = await Promise.all([
    Order.find({ user: userId, createdAt: { $gte: since }, status: { $ne: 'cancelled' } })
      .select('items.product createdAt')
      .sort({ createdAt: -1 })
      .limit(50)
      .lean(),
    Wishlist.findOne({ userId }).select('items').lean(),
    ProductInteraction.find({ user: userId }).sort({ at: -1 }).limit(200).lean(),
  ]);
  const signals: Signal[] = [];
  const purchased = new Set<string>();
  for (const o of orders) {
    for (const item of o.items) {
      purchased.add(String(item.product));
      signals.push({ product: String(item.product), weight: INTEREST_WEIGHTS.purchase, at: o.createdAt });
    }
  }
  const saved = new Set<string>();
  for (const item of (wishlist?.items ?? []).slice(-100)) {
    saved.add(String(item.productId));
    signals.push({ product: String(item.productId), weight: INTEREST_WEIGHTS.wishlist, at: item.addedAt });
  }
  for (const i of interactions) signals.push({ product: String(i.product), weight: INTEREST_WEIGHTS[i.type], at: i.at });
  return { signals, purchased, saved };
};

const top = (scores: Map<string, number>, n: number) =>
  [...scores.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, n);

/** The account's interests: categories (with their parent, at half weight) and brands. */
const interestsOf = async (signals: Signal[], tree: CategoryTree) => {
  const ids = [...new Set(signals.map((s) => s.product))].filter((id) => mongoose.isValidObjectId(id));
  const products = await Product.find({ _id: { $in: ids } }).select('categoryId brand').lean();
  const byId = new Map(products.map((p) => [String(p._id), p]));
  const categories = new Map<string, number>();
  const brands = new Map<string, number>();
  const add = (map: Map<string, number>, key: string, points: number) => map.set(key, (map.get(key) ?? 0) + points);
  for (const s of signals) {
    const p = byId.get(s.product);
    if (!p) continue;
    const points = s.weight * fade(s.at);
    const node = p.categoryId ? tree.byId.get(String(p.categoryId)) : undefined;
    if (node?.visible) {
      add(categories, node.id, points);
      const parent = node.ancestors.at(-1);
      if (parent?.visible) add(categories, parent.id, points / 2);
    }
    if (p.brand) add(brands, p.brand.toLowerCase(), points);
  }
  return { categories: top(categories, 5), brands: top(brands, 5) };
};

/** Trending first, then the newest products: for guests and accounts without history. */
const popularIds = async (exclude: Set<string>) =>
  cached('ranking:popular', async () => {
    const trending = await trendingRanking();
    const newest = await Product.find(AVAILABLE).select('_id').sort({ createdAt: -1, _id: -1 }).limit(RANKING_MAX).lean();
    const ids: Id[] = [];
    const seen = new Set<string>();
    for (const id of [...trending.map((t) => t.id), ...newest.map((p) => p._id as Id)]) {
      if (seen.has(String(id))) continue;
      seen.add(String(id));
      ids.push(id);
    }
    return ids.slice(0, RANKING_MAX);
  }).then((ids) => ids.filter((id) => !exclude.has(String(id))));

interface Recommendations {
  ids: Id[];
  basis: RecommendationBasis;
  interests: string[];
}

/** Per account for a minute: the list is the account's own, so it is kept under its id only. */
const personalCache = new Map<string, { at: number; value: Recommendations }>();

const recommend = async (userId: string | null): Promise<Recommendations> => {
  if (!userId || !mongoose.isValidObjectId(userId)) return { ids: await popularIds(new Set()), basis: 'popular', interests: [] };
  const { cacheMs } = shelfSettings();
  const hit = personalCache.get(userId);
  if (cacheMs && hit && Date.now() - hit.at < cacheMs) return hit.value;

  const user = new mongoose.Types.ObjectId(userId);
  const [{ signals, purchased, saved }, tree] = await Promise.all([signalsOf(user), loadCategoryTree()]);
  // Already bought or already saved: nothing to discover there.
  const exclude = new Set([...purchased, ...saved]);
  const { categories, brands } = signals.length ? await interestsOf(signals, tree) : { categories: [], brands: [] };

  let value: Recommendations;
  if (!categories.length && !brands.length) {
    value = { ids: await popularIds(exclude), basis: 'popular', interests: [] };
  } else {
    const nodes = categories.map(([id]) => tree.byId.get(id)).filter((n) => n !== undefined);
    const categoryIds = nodes.flatMap((n) => visibleSubtree(n).map((c) => c._id));
    const brandNames = brands.map(([b]) => b);
    const candidates = await Product.find({
      ...AVAILABLE,
      _id: { $nin: [...exclude].filter((id) => mongoose.isValidObjectId(id)).map((id) => new mongoose.Types.ObjectId(id)) },
      $or: [{ categoryId: { $in: categoryIds } }, { brand: { $in: brandNames.map((b) => new RegExp(`^${b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')) } }],
    })
      .select('_id categoryId brand rating reviews createdAt')
      .limit(400)
      .lean();

    // A category counts for its products and everything below it.
    const categoryScore = new Map<string, number>();
    for (const [id, score] of categories) {
      const node = tree.byId.get(id);
      if (node) for (const c of visibleSubtree(node)) categoryScore.set(c.id, Math.max(categoryScore.get(c.id) ?? 0, score));
    }
    const maxCategory = Math.max(1e-9, ...categories.map(([, s]) => s));
    const maxBrand = Math.max(1e-9, ...brands.map(([, s]) => s));
    const brandScore = new Map(brands);
    const scored = candidates
      .map((p) => ({
        id: p._id as Id,
        score:
          (3 * (categoryScore.get(String(p.categoryId)) ?? 0)) / maxCategory +
          (1.5 * (brandScore.get(String(p.brand).toLowerCase()) ?? 0)) / maxBrand +
          // Between two equally fitting products, the better rated one (with reviews behind the rating).
          0.5 * ((p.rating ?? 0) / 5) * Math.min(1, (p.reviews ?? 0) / 20),
      }))
      .sort((a, b) => b.score - a.score || String(a.id).localeCompare(String(b.id)));

    const ids = scored.map((s) => s.id);
    const seen = new Set(ids.map(String));
    // Not enough of the customer's own: popular products make up the rest.
    if (ids.length < RANKING_MAX) for (const id of await popularIds(exclude)) if (!seen.has(String(id))) ids.push(id);
    value = { ids: ids.slice(0, RANKING_MAX), basis: 'personal', interests: nodes.slice(0, 3).map((n) => n.name) };
  }
  if (cacheMs) {
    if (personalCache.size >= 1000) personalCache.clear();
    personalCache.set(userId, { at: Date.now(), value });
  }
  return value;
};

/** For tests. */
export const clearPersonalCache = () => personalCache.clear();

const forYouPage = async (userId: string | null, page: Page) => {
  const { ids, basis, interests } = await recommend(userId);
  const slice = ids.slice(skipOf(page), skipOf(page) + page.limit);
  return { products: await productsByIds(slice, AVAILABLE), total: ids.length, basis, ...(basis === 'personal' && { interests }) };
};

// ---------- What the controller uses ----------

export const SHELF_KEYS: readonly ShelfKey[] = ['flashDeals', 'newArrivals', 'trending', 'bestSellers', 'under500', 'forYou'];

/** One page of one shelf. `userId`: For You only, from the verified access token. */
export const shelfPage = async (key: ShelfKey, page: Page, userId: string | null) => {
  const result = await (key === 'forYou' ? forYouPage(userId, page) : sharedShelf(key, page));
  // Campaign prices by the clock of this request, not of the moment the shelf was cached (docs/CAMPAIGNS.md).
  return { ...result, products: result.products.map(withCampaign) };
};

/** The first products of every shelf. One that fails is marked failed; the others still come. */
export const allShelves = async (limit: number, userId: string | null): Promise<Record<ShelfKey, Shelf>> => {
  const results = await Promise.allSettled(SHELF_KEYS.map((key) => shelfPage(key, { page: 1, limit }, userId)));
  return Object.fromEntries(
    SHELF_KEYS.map((key, i) => {
      const r = results[i];
      if (r.status === 'fulfilled') return [key, { key, ...r.value } as unknown as Shelf];
      console.error(`[homepage] ${key} shelf failed:`, (r.reason as Error)?.message);
      return [key, { key, products: [], total: 0, failed: true }];
    }),
  ) as Record<ShelfKey, Shelf>;
};
