import type { CartCheckItem, FrequentlyBoughtTogether, RecommendedProduct } from '@shopsphere/shared';
import mongoose, { type PipelineStage } from 'mongoose';
import Order, { unitsLeft } from '../models/Order.ts';
import Product, { LISTED, LIVE } from '../models/Product.js';
// Customer-facing: with the campaign price while a campaign runs (docs/CAMPAIGNS.md).
import { shopProductJson as productJson } from './campaignPricing.ts';
import { intFromEnv } from '../utils/otp.ts';
import { loadCategoryTree, visibleSubtree, type CategoryNode, type CategoryTree } from './categoryTree.ts';
import { PURCHASABLE } from './productListing.ts';

// Recommendations on the product page (docs/RECOMMENDATIONS.md). Plain rules over real data:
//
//  - Frequently Bought Together: products in the same orders as this one. Without enough orders, related
//    products that go with it (same brand in another category, a sibling category, shared tags, cheaper),
//    marked as such: never presented as bought together.
//  - Similar Products: a weighted score over category, sub-category, tags, price, brand and attributes.
//  - Customers Also Bought: what the customers who bought this product bought in their orders.
//
// Rankings (ids and scores) are cached for a short while; the products themselves are read fresh on every
// request, so prices, stock and availability are always current.

type Id = mongoose.Types.ObjectId;
type Filter = Record<string, unknown>;
type Doc = Parameters<typeof productJson>[0];
/** A product before it is sent: its dates are still Dates (shared/src/recommendation.ts after JSON). */
type ProductOut = ReturnType<typeof productJson>;
type Recommended = Omit<RecommendedProduct, 'product'> & { product: ProductOut };
type Together = Omit<FrequentlyBoughtTogether, 'product' | 'items'> & { product: ProductOut; items: Recommended[] };
type CartCheck = Omit<CartCheckItem, 'product'> & { product: ProductOut | null };

/** Weights of the Similar Products score, in points out of 100. Configurable (SIMILAR_WEIGHTS). */
export const DEFAULT_SIMILAR_WEIGHTS = { category: 30, subcategory: 20, tags: 20, price: 10, brand: 10, attributes: 10 };
export type SimilarWeights = typeof DEFAULT_SIMILAR_WEIGHTS;

/** "category=30,subcategory=20,…": a missing or unreadable weight keeps its default. */
export const similarWeights = (): SimilarWeights => {
  const weights = { ...DEFAULT_SIMILAR_WEIGHTS };
  for (const part of (process.env.SIMILAR_WEIGHTS ?? '').split(',')) {
    const [key, value] = part.split('=').map((s) => s.trim());
    const n = Number(value);
    if (key in weights && Number.isFinite(n) && n >= 0 && n <= 100) weights[key as keyof SimilarWeights] = n;
  }
  return weights;
};

export const recommendationSettings = () => ({
  /** Orders a pair needs before it counts as bought together. */
  fbtMinOrders: intFromEnv('FBT_MIN_ORDERS', 2, 1, 1000),
  /** Customers a product needs before it is shown as also bought. */
  alsoBoughtMinCustomers: intFromEnv('ALSO_BOUGHT_MIN_CUSTOMERS', 2, 1, 1000),
  /** Lowest Similar score (0-100) shown. */
  similarMinScore: intFromEnv('SIMILAR_MIN_SCORE', 25, 0, 100),
  cacheMs: intFromEnv('RECOMMENDATION_CACHE_SECONDS', 300, 0, 86_400) * 1000,
});

/** Companions next to the product in Frequently Bought Together. */
export const FBT_MAX = 3;
const RANKING_MAX = 48;
/** Customers of a product looked at for Customers Also Bought: the most recent ones. */
const CUSTOMERS_MAX = 500;
const CANDIDATES_MAX = 300;

const CARD_FIELDS =
  'title slug brand category categoryId price oldPrice rating reviews stock lowStockThreshold availability sold image isFlashSale flashSaleEndsAt isBestSeller isNewArrival isFeatured seller createdAt';
const SCORING_FIELDS = '_id title brand categoryId tags price highlights rating reviews stock availability';

/** In the shop and can be put in the cart now. */
const AVAILABLE = { ...LISTED, ...PURCHASABLE };

// ---------- Cache of rankings ----------

interface Ranked {
  id: string;
  score: number;
  reason: string;
  count?: number;
  basis?: 'history' | 'related';
}

const cache = new Map<string, { at: number; value: Promise<Ranked[]> }>();
const CACHE_MAX = 2000;

const cached = (key: string, load: () => Promise<Ranked[]>) => {
  const { cacheMs } = recommendationSettings();
  if (!cacheMs) return load();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < cacheMs) return hit.value;
  if (cache.size >= CACHE_MAX) cache.clear();
  const value = load();
  cache.set(key, { at: Date.now(), value });
  // A failed calculation isn't kept.
  value.catch(() => cache.delete(key));
  return value;
};

/** Orders were placed or products changed: work everything out again on the next request. */
export const clearRecommendationCache = () => cache.clear();

// ---------- Helpers ----------

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
const STOP_WORDS = new Set(['with', 'from', 'that', 'this', 'your', 'have', 'into', 'more', 'than', 'each', 'every', 'also', 'only', 'other', 'about', 'they', 'them', 'their', 'what', 'when', 'which', 'while', 'over', 'under', 'just', 'like', 'very', 'made']);

const jaccard = (a: Set<string>, b: Set<string>) => {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const x of a) if (b.has(x)) shared++;
  return shared / (a.size + b.size - shared);
};
const sharedOf = (a: Set<string>, b: Set<string>) => [...a].filter((x) => b.has(x));

/** 1 for the same price, 0 from three times as much (or a third) on. */
const priceCloseness = (a: number, b: number) => (a > 0 && b > 0 ? Math.max(0, 1 - Math.abs(Math.log(a / b)) / Math.log(3)) : 0);

const popularity = (p: { rating?: number; reviews?: number }) => ((p.rating ?? 0) / 5) * Math.min(1, (p.reviews ?? 0) / 50);

const isAvailable = (p: { stock?: number; availability?: string }) =>
  (p.stock ?? 0) > 0 && !['coming_soon', 'discontinued'].includes(p.availability ?? 'available');

interface Scorable {
  _id: Id;
  title: string;
  brand: string;
  categoryId?: Id | null;
  tags?: string[];
  price: number;
  highlights?: string[];
  rating?: number;
  reviews?: number;
  stock?: number;
  availability?: string;
}

const nodeOf = (tree: CategoryTree, p: Scorable) => (p.categoryId ? tree.byId.get(String(p.categoryId)) : undefined);
/** The main category a product is in (Electronics for a phone). */
const departmentOf = (node?: CategoryNode) => (node ? (node.ancestors[0] ?? node) : undefined);
const tagsOf = (p: Scorable) => new Set((p.tags ?? []).map((t) => t.toLowerCase().trim()).filter(Boolean));
const brandOf = (p: Scorable) => (p.brand ?? '').toLowerCase().trim();
/** Two products without a brand don't share one. */
const sharesBrand = (a: Scorable, b: Scorable) => brandOf(a) !== '' && brandOf(a) === brandOf(b);

/** Products in the database, in the order of `ranked`, that still match `filter`. One query. */
const hydrate = async (ranked: Ranked[], filter: Filter, limit: number): Promise<Recommended[]> => {
  const ids = ranked.map((r) => new mongoose.Types.ObjectId(r.id));
  const docs = await Product.find({ _id: { $in: ids }, ...filter }).select(CARD_FIELDS);
  const byId = new Map(docs.map((d) => [String(d._id), d]));
  const out: Recommended[] = [];
  for (const r of ranked) {
    const doc = byId.get(r.id);
    if (!doc) continue;
    out.push({ product: productJson(doc as Doc), score: r.score, reason: r.reason, ...(r.count !== undefined && { count: r.count }), ...(r.basis && { basis: r.basis }) });
    if (out.length >= limit) break;
  }
  return out;
};

/** The product being looked at, if it is in the shop at all (unlisted ones too: they open by link). */
const loadCurrent = (productId: string) =>
  mongoose.isValidObjectId(productId) ? Product.findOne({ _id: productId, ...LIVE }).select(`${SCORING_FIELDS} ${CARD_FIELDS}`).lean<Scorable>() : null;

// ---------- Order data ----------

/**
 * Order lines still going ahead: the order wasn't cancelled and its payment didn't fail, the line's own part
 * (its seller's) wasn't cancelled or returned, and not every unit of it was cancelled.
 */
const liveLines = (match: Filter): PipelineStage[] => [
  { $match: { ...match, paymentStatus: { $ne: 'failed' }, status: { $ne: 'cancelled' } } },
  { $project: { user: 1, status: 1, fulfillments: { seller: 1, status: 1 }, items: { product: 1, seller: 1, quantity: 1, cancelledQuantity: 1 } } },
  { $unwind: '$items' },
  {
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
  { $addFields: { lineStatus: { $ifNull: ['$part.status', '$status'] }, units: unitsLeft('$items') } },
  { $match: { lineStatus: { $nin: ['cancelled', 'returned'] }, units: { $gt: 0 } } },
];

/** Products in the same orders as `productId`, with how many orders each shares with it. */
export const coPurchases = async (productId: string): Promise<{ id: string; orders: number }[]> => {
  const id = new mongoose.Types.ObjectId(productId);
  const rows = await Order.aggregate<{ _id: Id; orders: number }>([
    ...liveLines({ 'items.product': id }),
    // One row per order and product: the same product twice in an order is one co-purchase.
    { $group: { _id: { order: '$_id', product: '$items.product' } } },
    { $group: { _id: '$_id.order', products: { $push: '$_id.product' } } },
    // Orders where this product's own line is still going ahead.
    { $match: { products: id } },
    { $unwind: '$products' },
    { $match: { products: { $ne: id } } },
    { $group: { _id: '$products', orders: { $sum: 1 } } },
    { $sort: { orders: -1, _id: 1 } },
    { $limit: RANKING_MAX * 2 },
  ]);
  return rows.map((r) => ({ id: String(r._id), orders: r.orders }));
};

/** What the customers who bought `productId` bought, in any of their orders, by how many of them. */
export const alsoBoughtByCustomers = async (productId: string): Promise<{ id: string; customers: number }[]> => {
  const id = new mongoose.Types.ObjectId(productId);
  const buyers = await Order.aggregate<{ _id: Id }>([
    ...liveLines({ 'items.product': id }),
    { $match: { 'items.product': id } },
    { $group: { _id: '$user', last: { $max: '$_id' } } },
    { $sort: { last: -1 } },
    { $limit: CUSTOMERS_MAX },
  ]);
  if (buyers.length === 0) return [];
  const rows = await Order.aggregate<{ _id: Id; customers: number }>([
    ...liveLines({ user: { $in: buyers.map((b) => b._id) } }),
    { $match: { 'items.product': { $ne: id } } },
    { $group: { _id: { product: '$items.product', user: '$user' } } },
    { $group: { _id: '$_id.product', customers: { $sum: 1 } } },
    { $sort: { customers: -1, _id: 1 } },
    { $limit: RANKING_MAX * 2 },
  ]);
  return rows.map((r) => ({ id: String(r._id), customers: r.customers }));
};

// ---------- Related products (by product data) ----------

/** Products that could be related: the same department, a shared tag or the same brand. One query. */
const candidatesFor = async (current: Scorable, tree: CategoryTree, filter: Filter) => {
  const department = departmentOf(nodeOf(tree, current));
  const tags = [...tagsOf(current)];
  const or: Filter[] = [];
  if (brandOf(current)) or.push({ brand: new RegExp(`^${brandOf(current).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') });
  if (department) or.push({ categoryId: { $in: visibleSubtree(department).map((n) => n._id) } });
  if (tags.length) or.push({ tags: { $in: current.tags ?? [] } });
  if (!or.length) return [];
  return Product.find({ ...filter, _id: { $ne: current._id }, $or: or }).select(SCORING_FIELDS).limit(CANDIDATES_MAX).lean<Scorable[]>();
};

/**
 * Similar Products: points out of 100.
 *   category:    the same main category (department), e.g. both Electronics
 *   subcategory: the same exact category, e.g. both Smartphones
 *   tags:        tags in common (Jaccard)
 *   price:       1 at the same price, 0 from three times as much on
 *   brand:       the same brand
 *   attributes:  words in common in the title and highlights (Jaccard)
 * Ties go to the better rated product.
 */
export const scoreSimilar = (current: Scorable, candidate: Scorable, tree: CategoryTree, weights = similarWeights()) => {
  const [a, b] = [nodeOf(tree, current), nodeOf(tree, candidate)];
  const sameLeaf = Boolean(a && b && a.id === b.id);
  const sameDepartment = Boolean(a && b && departmentOf(a)?.id === departmentOf(b)?.id);
  const shared = sharedOf(tagsOf(current), tagsOf(candidate));
  const tagFit = jaccard(tagsOf(current), tagsOf(candidate));
  const priceFit = priceCloseness(current.price, candidate.price);
  const sameBrand = sharesBrand(current, candidate);
  const attributesOf = (p: Scorable) => new Set(words([p.title, ...(p.highlights ?? [])].join(' ')));
  const attributeFit = jaccard(attributesOf(current), attributesOf(candidate));

  const score =
    weights.category * Number(sameDepartment) +
    weights.subcategory * Number(sameLeaf) +
    weights.tags * tagFit +
    weights.price * priceFit +
    weights.brand * Number(sameBrand) +
    weights.attributes * attributeFit;
  const total = Object.values(weights).reduce((s, w) => s + w, 0) || 1;

  const reasons: string[] = [];
  if (sameLeaf && b) reasons.push(`Also in ${b.name}`);
  else if (sameDepartment && b) reasons.push(`Also in ${departmentOf(b)?.name}`);
  if (sameBrand) reasons.push(`Same brand`);
  if (shared.length) reasons.push(`Shares ${shared.slice(0, 2).join(', ')}`);
  if (priceFit >= 0.7) reasons.push('Similar price');
  return { score: Math.round((score / total) * 1000) / 10, reason: reasons.join(' · ') || 'Related product' };
};

/**
 * Goes with the product, for Frequently Bought Together when orders don't say enough. Not more of the same
 * thing (another phone), but what is bought around it: the same brand in another category, a sibling
 * category, shared tags; cheaper than it, as accessories are.
 */
export const scoreCompanion = (current: Scorable, candidate: Scorable, tree: CategoryTree) => {
  const [a, b] = [nodeOf(tree, current), nodeOf(tree, candidate)];
  const sameLeaf = Boolean(a && b && a.id === b.id);
  const sibling = Boolean(a && b && !sameLeaf && departmentOf(a)?.id === departmentOf(b)?.id);
  const sameBrand = sharesBrand(current, candidate);
  const shared = sharedOf(tagsOf(current), tagsOf(candidate));
  const ratio = current.price > 0 ? candidate.price / current.price : 1;

  let score = 40 * jaccard(tagsOf(current), tagsOf(candidate));
  if (sameBrand && !sameLeaf) score += 25;
  if (sibling) score += 20;
  if (sameLeaf) score += 5;
  if (ratio <= 0.6) score += 15;
  else if (ratio > 1) score -= 15;

  const reasons: string[] = [];
  if (sameBrand && !sameLeaf) reasons.push(`Same brand: ${candidate.brand}`);
  if (sibling && b) reasons.push(`From ${b.name}`);
  if (shared.length) reasons.push(`Shares ${shared.slice(0, 2).join(', ')}`);
  return { score: Math.round(score * 10) / 10, reason: reasons.join(' · ') || 'Related product' };
};

const ranked = <T extends Scorable>(list: T[], scoreOf: (p: T) => { score: number; reason: string }, min: number): Ranked[] =>
  list
    .map((p) => ({ p, ...scoreOf(p) }))
    .filter((r) => r.score >= min)
    // Products that can be bought first, then by score, then the better rated.
    .sort((x, y) => Number(isAvailable(y.p)) - Number(isAvailable(x.p)) || y.score - x.score || popularity(y.p) - popularity(x.p) || String(x.p._id).localeCompare(String(y.p._id)))
    .slice(0, RANKING_MAX)
    .map((r) => ({ id: String(r.p._id), score: r.score, reason: r.reason }));

// ---------- The sections ----------

const similarRanking = (current: Scorable, tree: CategoryTree) =>
  cached(`similar:${current._id}`, async () => {
    const { similarMinScore } = recommendationSettings();
    const weights = similarWeights();
    return ranked(await candidatesFor(current, tree, LISTED), (p) => scoreSimilar(current, p, tree, weights), similarMinScore);
  });

const companionRanking = (current: Scorable, tree: CategoryTree) =>
  cached(`companion:${current._id}`, async () =>
    ranked(await candidatesFor(current, tree, AVAILABLE), (p) => scoreCompanion(current, p, tree), 20).map((r) => ({ ...r, basis: 'related' as const })),
  );

const historyRanking = (current: Scorable) =>
  cached(`fbt:${current._id}`, async () => {
    const { fbtMinOrders } = recommendationSettings();
    return (await coPurchases(String(current._id)))
      .filter((r) => r.orders >= fbtMinOrders)
      .map((r) => ({ id: r.id, score: r.orders, count: r.orders, basis: 'history' as const, reason: `Bought together in ${r.orders} orders` }));
  });

const alsoBoughtRanking = (current: Scorable) =>
  cached(`also:${current._id}`, async () => {
    const { alsoBoughtMinCustomers } = recommendationSettings();
    return (await alsoBoughtByCustomers(String(current._id)))
      .filter((r) => r.customers >= alsoBoughtMinCustomers)
      .map((r) => ({ id: r.id, score: r.customers, count: r.customers, reason: `Bought by ${r.customers} customers who bought this` }));
  });

/** Frequently Bought Together: from orders first, topped up with related products that go with it. */
const fbtFor = async (current: Scorable, tree: CategoryTree, limit = FBT_MAX): Promise<Recommended[]> => {
  const history = await hydrate(await historyRanking(current), AVAILABLE, limit);
  if (history.length >= limit) return history;
  const have = new Set(history.map((h) => h.product.id));
  const related = (await companionRanking(current, tree)).filter((r) => !have.has(r.id));
  return [...history, ...(await hydrate(related, AVAILABLE, limit - history.length))];
};

const basisOf = (items: Recommended[]): Together['basis'] => {
  const fromHistory = items.filter((i) => i.basis === 'history').length;
  return fromHistory === 0 ? 'related' : fromHistory === items.length ? 'history' : 'mixed';
};

const currentJson = async (current: Scorable) => {
  const doc = await Product.findById(current._id).select(CARD_FIELDS);
  return productJson(doc as Doc);
};

/** null: no such product in the shop. */
export const frequentlyBoughtTogether = async (productId: string): Promise<Together | null> => {
  const current = await loadCurrent(productId);
  if (!current) return null;
  const tree = await loadCategoryTree();
  const items = await fbtFor(current, tree);
  return { product: await currentJson(current), items, basis: basisOf(items) };
};

export const similarProducts = async (productId: string, limit: number): Promise<Recommended[] | null> => {
  const current = await loadCurrent(productId);
  if (!current) return null;
  return hydrate(await similarRanking(current, await loadCategoryTree()), LISTED, limit);
};

export const customersAlsoBought = async (productId: string, limit: number): Promise<Recommended[] | null> => {
  const current = await loadCurrent(productId);
  if (!current) return null;
  return hydrate(await alsoBoughtRanking(current), LISTED, limit);
};

/**
 * Every section for the product page, without a product twice: Frequently Bought Together first, then
 * Similar Products, then Customers Also Bought. Never the product itself.
 */
export const productRecommendations = async (productId: string, limit: number) => {
  const current = await loadCurrent(productId);
  if (!current) return null;
  const tree = await loadCategoryTree();
  const [items, similarRanked, alsoRanked, product] = await Promise.all([fbtFor(current, tree), similarRanking(current, tree), alsoBoughtRanking(current), currentJson(current)]);

  const shown = new Set([String(current._id), ...items.map((i) => i.product.id)]);
  const similar = await hydrate(similarRanked.filter((r) => !shown.has(r.id)), LISTED, limit);
  for (const s of similar) shown.add(s.product.id);
  const customersAlsoBought = await hydrate(alsoRanked.filter((r) => !shown.has(r.id)), LISTED, limit);

  return { frequentlyBoughtTogether: { product, items, basis: basisOf(items) }, similar, customersAlsoBought };
};

// ---------- Adding several products to the cart ----------

/**
 * The products as they are now, before they go in the cart together: the price and stock from the database,
 * never from the browser, and whether each can be ordered.
 */
export const checkForCart = async (productIds: string[]): Promise<CartCheck[]> => {
  const ids = [...new Set(productIds)];
  const docs = await Product.find({ _id: { $in: ids }, ...LIVE }).select(CARD_FIELDS);
  const byId = new Map(docs.map((d) => [String(d._id), d]));
  return ids.map((productId) => {
    const doc = byId.get(productId);
    if (!doc) return { productId, product: null, orderable: false, problem: 'This product is no longer available' };
    const product = productJson(doc as Doc);
    const availability = (doc as unknown as { availability?: string }).availability ?? 'available';
    const problem =
      availability === 'discontinued'
        ? 'This product has been discontinued'
        : availability === 'coming_soon'
          ? 'This product isn’t on sale yet'
          : product.stock <= 0
            ? 'Out of stock'
            : undefined;
    return { productId, product, orderable: !problem, ...(problem && { problem }) };
  });
};
