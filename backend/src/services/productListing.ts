import type { ProductDeal, ProductFacets, ProductSort, SearchSuggestion, StockStatus } from '@shopsphere/shared';
import type { PipelineStage } from 'mongoose';
import Product, { DEFAULT_LOW_STOCK, LISTED, LIVE } from '../models/Product.js';
// Customer-facing: with the campaign price while a campaign runs (docs/CAMPAIGNS.md).
import { shopProductJson as productJson } from './campaignPricing.ts';
import { OBJECT_ID_RE, skipFor } from '../validators/commonValidator.ts';
import type { ProductFilterQuery } from '../validators/productValidator.ts';
import { sumCounts, visibleSubtree, type CategoryNode, type CategoryTree } from './categoryTree.ts';

// Filtering, sorting, counting and paging of product lists, shared by the shop (GET /api/v1/products)
// and the category pages (GET /api/v1/categories/.../products). See docs/PRODUCT_FILTERS.md.
//
// Choices within one filter are alternatives (Apple OR Samsung); the filters themselves all have to
// match (brand AND price AND rating...).

type Filter = Record<string, unknown>;
type Sort = Record<string, 1 | -1>;

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- One product ----------

/** The product customers open at /product/<ref>: its id, or its slug in shared links. Both are indexed. */
export const liveProduct = (ref: string): Filter => ({ ...(OBJECT_ID_RE.test(ref) ? { _id: ref } : { slug: ref }), ...LIVE });

// ---------- Filters ----------

/** In stock and on sale now. */
export const PURCHASABLE = { stock: { $gt: 0 }, availability: { $nin: ['coming_soon', 'discontinued'] } };

/** Below its regular price. A product without a regular price compares as lower, so it doesn't match. */
const ON_SALE = { $expr: { $gt: ['$oldPrice', '$price'] } };

/**
 * A flash deal running at `now`: marked as one by an admin, really below its regular price, and not past
 * its end (if it has one). Flash Deals on the homepage and the shop's "Flash" filter both use this.
 */
export const activeFlashDeal = (now = new Date()): Filter => ({
  isFlashSale: true,
  ...ON_SALE,
  $or: [{ flashSaleEndsAt: null }, { flashSaleEndsAt: { $gt: now } }],
});

/** in_stock: can be ordered now, the low ones too. A product that isn't on sale yet is in neither. */
const STOCK: Record<StockStatus, Filter> = {
  in_stock: PURCHASABLE,
  low_stock: { ...PURCHASABLE, $expr: { $lte: ['$stock', { $ifNull: ['$lowStockThreshold', DEFAULT_LOW_STOCK] }] } },
  out_of_stock: { stock: { $not: { $gt: 0 } } },
};

/** Made per request: whether a flash deal still runs depends on the time. */
const dealFilters = (): Record<ProductDeal, Filter> => ({
  sale: ON_SALE,
  flash: activeFlashDeal(),
  featured: { isFeatured: true },
  best: { isBestSeller: true },
  new: { isNewArrival: true },
});

/** The thresholds the filter panel offers. The API takes any number from 0 to 5. */
const RATINGS = [4, 3, 2, 1];

const allOf = (conditions: Filter[]): Filter => (conditions.length ? { $and: conditions } : {});
const anyOf = (conditions: Filter[]): Filter => ({ $or: conditions });

type FilterGroup = 'category' | 'brand' | 'price' | 'rating' | 'stock' | 'deal';

/** In any of these categories or their sub-categories. An unknown or hidden one has no products to show. */
const inCategories = (slugs: string[], tree: CategoryTree | null): Filter => {
  const nodes = slugs.map((slug) => tree?.bySlug.get(slug)).filter((node) => node?.visible) as CategoryNode[];
  return { categoryId: { $in: nodes.flatMap((node) => visibleSubtree(node).map((c) => c._id)) } };
};

/** One condition per filter in use. `tree` is only needed to look up categories. */
const filterGroups = (q: ProductFilterQuery, tree: CategoryTree | null) => {
  const groups: Partial<Record<FilterGroup, Filter>> = {};
  if (q.category.length) groups.category = inCategories(q.category, tree);
  if (q.brand.length) groups.brand = { brand: { $in: q.brand.map((b) => new RegExp(`^${escapeRegex(b.slice(0, 40))}$`, 'i')) } };
  if (q.minPrice !== undefined || q.maxPrice !== undefined) {
    groups.price = { price: { ...(q.minPrice !== undefined && { $gte: q.minPrice }), ...(q.maxPrice !== undefined && { $lte: q.maxPrice }) } };
  }
  if (q.rating !== undefined) groups.rating = { rating: { $gte: q.rating } };
  const stock = new Set<StockStatus>(q.stock);
  if (q.inStock) stock.add('in_stock');
  if (stock.size) groups.stock = anyOf([...stock].map((s) => STOCK[s]));
  if (q.deal.length) {
    const deals = dealFilters();
    groups.deal = anyOf(q.deal.map((d) => deals[d]));
  }
  return groups;
};

/** The database filter: `base` (which products the list is about) and every filter in use. */
export const productFilter = (base: Filter, q: ProductFilterQuery, tree: CategoryTree | null): Filter =>
  allOf([base, ...Object.values(filterGroups(q, tree))]);

// ---------- Searching ----------

/** The start of a word. In JavaScript it needs the "u" flag; the database always reads it this way. */
const WORD_START = '(^|[^\\p{L}\\p{N}])';
const MAX_WORDS = 8;

export interface ProductSearch {
  filter: Filter;
  /** How well a product fits: its name first, then the brand, the tags and the category. */
  score: unknown;
}

/**
 * Finds products by what was typed: as a whole anywhere in the name, the brand or the category, or word by
 * word ("galaxy ultra"), where each must start a word in one of those. The suggestions under the search
 * box highlight by the same rule (frontend/src/utils/highlight.ts).
 */
export const productSearch = (search: string, tree: CategoryTree): ProductSearch => {
  const categoryIds = (re: RegExp) =>
    tree.all.filter((c) => c.visible && re.test(c.name)).flatMap((c) => visibleSubtree(c).map((n) => n._id));
  const found = (text: string, start: string): Filter => {
    const re = new RegExp(start + escapeRegex(text), 'iu');
    return anyOf([
      { title: re },
      { brand: re },
      { category: re },
      { subcategory: re },
      { tags: new RegExp(WORD_START + escapeRegex(text), 'iu') },
      { categoryId: { $in: categoryIds(re) } },
    ]);
  };

  const words = [...new Set(search.split(' '))].slice(0, MAX_WORDS);
  const text = escapeRegex(search);
  const points = (input: string, regex: string, score: number) => ({
    $cond: [{ $regexMatch: { input, regex, options: 'i' } }, score, 0],
  });
  return {
    filter: words.length > 1 ? anyOf([found(search, ''), allOf(words.map((word) => found(word, WORD_START)))]) : found(search, ''),
    score: {
      $add: [
        points('$title', text, 20),
        points('$title', WORD_START + text, 10),
        points('$title', `^${text}`, 10),
        points('$brand', `^${text}$`, 25),
        points('$brand', text, 5),
        { $cond: [{ $in: [{ $literal: search.toLowerCase() }, { $ifNull: ['$tags', []] }] }, 8, 0] },
        points('$category', text, 4),
        { $cond: [{ $in: ['$categoryId', categoryIds(new RegExp(text, 'iu'))] }, 4, 0] },
        ...(words.length > 1 ? words.map((word) => points('$title', WORD_START + escapeRegex(word), 3)) : []),
      ],
    },
  };
};

// ---------- Sorting ----------

/** `score`: worked out for each product by the database, for orders no stored field gives. */
export interface ProductOrder {
  sort: Sort;
  score?: unknown;
}

const DISCOUNT_SHARE = {
  $cond: [{ $gt: ['$oldPrice', '$price'] }, { $divide: [{ $subtract: ['$oldPrice', '$price'] }, '$oldPrice'] }, 0],
};

const SORTS: Record<Exclude<ProductSort, 'relevance'>, ProductOrder> = {
  price_asc: { sort: { price: 1 } },
  price_desc: { sort: { price: -1 } },
  rating: { sort: { rating: -1, reviews: -1 } },
  newest: { sort: { createdAt: -1 } },
  popular: { sort: { sold: -1 } },
  discount: { score: DISCOUNT_SHARE, sort: { score: -1, sold: -1 } },
};

/** sortBy=...&sortOrder=asc|desc, the older way to ask for an order. */
const SORT_FIELDS: Record<NonNullable<ProductFilterQuery['sortBy']>, string[]> = {
  price: ['price'],
  newest: ['createdAt'],
  popularity: ['sold'],
  rating: ['rating', 'reviews'],
};

/** `usual`: the list's own order, for "relevance" when nothing was searched for. `score`: the search's. */
export const productOrder = (
  { sort, sortBy, sortOrder }: Pick<ProductFilterQuery, 'sort' | 'sortBy' | 'sortOrder'>,
  usual: Sort,
  score?: unknown,
): ProductOrder => {
  if (sortBy) {
    // Cheapest first for prices; newest / best first for the rest.
    const direction = (sortOrder ?? (sortBy === 'price' ? 'asc' : 'desc')) === 'asc' ? 1 : -1;
    return { sort: Object.fromEntries(SORT_FIELDS[sortBy].map((f) => [f, direction])) };
  }
  if (sort && sort !== 'relevance') return SORTS[sort];
  return score ? { score, sort: { score: -1, reviews: -1 } } : { sort: usual };
};

// ---------- Reading ----------

/** The products of one page, in order. `fields`: only these (names with spaces), else all. */
const findPage = async (filter: Filter, { sort, score }: ProductOrder, paging: { page: number; limit: number }, fields = '') => {
  // _id last: products with equal values keep one order, so none repeats on the next page. It goes
  // the way of the field before it, so one index serves both directions.
  const order: Sort = { ...sort, _id: Object.values(sort).at(-1) ?? -1 };
  const skip = skipFor(paging);
  if (!score) return Product.find(filter).select(fields).sort(order).skip(skip).limit(paging.limit);

  // The database scores and orders ids only; the page's products are then read as usual.
  const sortFields = Object.fromEntries(Object.keys(sort).filter((f) => f !== 'score').map((f) => [f, 1]));
  const rows: { _id: unknown }[] = await Product.aggregate([
    { $match: filter },
    { $project: { ...sortFields, score } },
    { $sort: order },
    { $skip: skip },
    { $limit: paging.limit },
  ] as PipelineStage[]);
  const found = new Map((await Product.find({ _id: { $in: rows.map((r) => r._id) } }).select(fields)).map((p) => [String(p._id), p]));
  return rows.flatMap((r) => found.get(String(r._id)) ?? []);
};

/** One page of products, with the total for the pager. */
export const listProductPage = async (filter: Filter, order: ProductOrder, { page, limit }: { page: number; limit: number }) => {
  const [products, total] = await Promise.all([findPage(filter, order, { page, limit }), Product.countDocuments(filter)]);
  return { products: products.map(productJson), total, page, limit, pages: Math.ceil(total / limit) };
};

/** The best matches for what is being typed, with only what a suggestion shows. */
export const suggestProducts = async (
  { search, category, limit }: { search: string; category: string[]; limit: number },
  tree: CategoryTree,
): Promise<SearchSuggestion[]> => {
  const { filter, score } = productSearch(search, tree);
  const scope = category.length ? [inCategories(category, tree)] : [];
  const products = await findPage(
    allOf([LISTED, filter, ...scope]),
    productOrder({}, {}, score),
    { page: 1, limit },
    'title brand categoryId price oldPrice image stock availability',
  );
  return products.map((product) => {
    const { id, title, brand, price, oldPrice, discount, image, stock, availability } = productJson(product);
    const node = tree.byId.get(String(product.categoryId));
    return {
      id,
      title,
      brand,
      categoryName: node?.visible ? node.name : '',
      price,
      ...(discount > 0 && { oldPrice }),
      discount,
      image,
      stock,
      availability,
    };
  });
};

/**
 * What the filter panel offers, with how many products each option has. An option is counted with the
 * other filters applied but not its own: with Samsung chosen, Apple still shows what it would add.
 * `scope`: the category whose page this is.
 */
export const productFacets = async (base: Filter, q: ProductFilterQuery, tree: CategoryTree, scope?: CategoryNode): Promise<ProductFacets> => {
  const groups = filterGroups(q, tree);
  const others = (own: FilterGroup) => ({
    $match: allOf(Object.entries(groups).filter(([group]) => group !== own).map(([, condition]) => condition)),
  });
  const counted = <K extends string | number>(own: FilterGroup, options: [K, Filter][]) =>
    Object.fromEntries(options.map(([name, condition]) => [`${own}_${name}`, [others(own), { $match: condition }, { $count: 'n' }]]));

  const [row] = await Product.aggregate([
    { $match: base },
    {
      $facet: {
        // "Apple" and "apple" are one brand.
        brands: [
          others('brand'),
          { $match: { brand: { $nin: ['', null] } } },
          { $group: { _id: { $toLower: '$brand' }, name: { $first: '$brand' }, count: { $sum: 1 } } },
          { $sort: { count: -1, _id: 1 } },
          { $project: { _id: 0, name: 1, count: 1 } },
        ],
        categories: [others('category'), { $group: { _id: '$categoryId', n: { $sum: 1 } } }],
        price: [others('price'), { $group: { _id: null, min: { $min: '$price' }, max: { $max: '$price' } } }],
        ...counted('rating', RATINGS.map((r) => [r, { rating: { $gte: r } }])),
        ...counted('stock', Object.entries(STOCK)),
        ...counted('deal', Object.entries(dealFilters())),
      },
    },
  ] as PipelineStage[]);

  const n = (name: string): number => row[name][0]?.n ?? 0;
  const inCategory = new Map((row.categories as { _id: unknown; n: number }[]).map((c) => [String(c._id), c.n]));
  const [price] = row.price as { min: number; max: number }[];
  return {
    brands: row.brands,
    categories: (scope ? visibleSubtree(scope) : tree.all.filter((c) => c.visible))
      .map((c) => ({ slug: c.slug, count: sumCounts(visibleSubtree(c), inCategory) }))
      .filter((c) => c.count > 0),
    price: price ? { min: price.min, max: price.max } : null,
    ratings: RATINGS.map((rating) => ({ rating, count: n(`rating_${rating}`) })),
    stock: { in_stock: n('stock_in_stock'), low_stock: n('stock_low_stock'), out_of_stock: n('stock_out_of_stock') },
    deals: { sale: n('deal_sale'), flash: n('deal_flash'), featured: n('deal_featured'), best: n('deal_best'), new: n('deal_new') },
  };
};
