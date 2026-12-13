import type { ProductDeal, ProductFacets, ProductSort, StockStatus } from '@shopsphere/shared';
import type { PipelineStage } from 'mongoose';
import Product, { DEFAULT_LOW_STOCK } from '../models/Product.js';
import { productJson } from '../utils/modelJson.ts';
import { skipFor } from '../validators/commonValidator.ts';
import type { ProductFilterQuery } from '../validators/productValidator.ts';
import { sumCounts, visibleSubtree, type CategoryNode, type CategoryTree } from './categoryTree.ts';

// Filtering, sorting, counting and paging of product lists, shared by the shop (GET /api/products)
// and the category pages (GET /api/categories/.../products). See docs/PRODUCT_FILTERS.md.
//
// Choices within one filter are alternatives (Apple OR Samsung); the filters themselves all have to
// match (brand AND price AND rating...).

type Filter = Record<string, unknown>;
type Sort = Record<string, 1 | -1>;

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- Filters ----------

const PURCHASABLE = { stock: { $gt: 0 }, availability: { $nin: ['coming_soon', 'discontinued'] } };

/** in_stock: can be ordered now, the low ones too. A product that isn't on sale yet is in neither. */
const STOCK: Record<StockStatus, Filter> = {
  in_stock: PURCHASABLE,
  low_stock: { ...PURCHASABLE, $expr: { $lte: ['$stock', { $ifNull: ['$lowStockThreshold', DEFAULT_LOW_STOCK] }] } },
  out_of_stock: { stock: { $not: { $gt: 0 } } },
};

const DEALS: Record<ProductDeal, Filter> = {
  // A product without a regular price compares as lower, so it doesn't match.
  sale: { $expr: { $gt: ['$oldPrice', '$price'] } },
  flash: { isFlashSale: true },
  featured: { isFeatured: true },
  best: { isBestSeller: true },
  new: { isNewArrival: true },
};

/** The thresholds the filter panel offers. The API takes any number from 0 to 5. */
const RATINGS = [4, 3, 2, 1];

const allOf = (conditions: Filter[]): Filter => (conditions.length ? { $and: conditions } : {});
const anyOf = (conditions: Filter[]): Filter => ({ $or: conditions });

type FilterGroup = 'category' | 'brand' | 'price' | 'rating' | 'stock' | 'deal';

/** One condition per filter in use. `tree` is only needed to look up categories. */
const filterGroups = (q: ProductFilterQuery, tree: CategoryTree | null) => {
  const groups: Partial<Record<FilterGroup, Filter>> = {};
  if (q.category.length) {
    // A category brings its sub-categories. An unknown or hidden one has no products to show.
    const nodes = q.category.map((slug) => tree?.bySlug.get(slug)).filter((node) => node?.visible) as CategoryNode[];
    groups.category = { categoryId: { $in: nodes.flatMap((node) => visibleSubtree(node).map((c) => c._id)) } };
  }
  if (q.brand.length) groups.brand = { brand: { $in: q.brand.map((b) => new RegExp(`^${escapeRegex(b.slice(0, 40))}$`, 'i')) } };
  if (q.minPrice !== undefined || q.maxPrice !== undefined) {
    groups.price = { price: { ...(q.minPrice !== undefined && { $gte: q.minPrice }), ...(q.maxPrice !== undefined && { $lte: q.maxPrice }) } };
  }
  if (q.rating !== undefined) groups.rating = { rating: { $gte: q.rating } };
  const stock = new Set<StockStatus>(q.stock);
  if (q.inStock) stock.add('in_stock');
  if (stock.size) groups.stock = anyOf([...stock].map((s) => STOCK[s]));
  if (q.deal.length) groups.deal = anyOf(q.deal.map((d) => DEALS[d]));
  return groups;
};

/** The database filter: `base` (which products the list is about) and every filter in use. */
export const productFilter = (base: Filter, q: ProductFilterQuery, tree: CategoryTree | null): Filter =>
  allOf([base, ...Object.values(filterGroups(q, tree))]);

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

/** How well a product fits what was typed: its name first, then the brand, the tags and the category. */
const searchScore = (search: string) => {
  const text = escapeRegex(search);
  const points = (input: string, regex: string, score: number) => ({
    $cond: [{ $regexMatch: { input, regex, options: 'i' } }, score, 0],
  });
  return {
    $add: [
      points('$title', text, 20),
      points('$title', `(^|[^\\p{L}\\p{N}])${text}`, 10), // a whole word, or the start of one
      points('$title', `^${text}`, 10),
      points('$brand', `^${text}$`, 25),
      points('$brand', text, 5),
      { $cond: [{ $in: [search.toLowerCase(), { $ifNull: ['$tags', []] }] }, 8, 0] },
      points('$category', text, 4),
    ],
  };
};

/** sortBy=...&sortOrder=asc|desc, the older way to ask for an order. */
const SORT_FIELDS: Record<NonNullable<ProductFilterQuery['sortBy']>, string[]> = {
  price: ['price'],
  newest: ['createdAt'],
  popularity: ['sold'],
  rating: ['rating', 'reviews'],
};

/** `usual`: the list's own order, for "relevance" when nothing was searched for. */
export const productOrder = (
  { sort, sortBy, sortOrder }: Pick<ProductFilterQuery, 'sort' | 'sortBy' | 'sortOrder'>,
  usual: Sort,
  search = '',
): ProductOrder => {
  if (sortBy) {
    // Cheapest first for prices; newest / best first for the rest.
    const direction = (sortOrder ?? (sortBy === 'price' ? 'asc' : 'desc')) === 'asc' ? 1 : -1;
    return { sort: Object.fromEntries(SORT_FIELDS[sortBy].map((f) => [f, direction])) };
  }
  if (sort && sort !== 'relevance') return SORTS[sort];
  return search ? { score: searchScore(search), sort: { score: -1, reviews: -1 } } : { sort: usual };
};

// ---------- Reading ----------

/** The products of one page, in order. */
const findPage = async (filter: Filter, { sort, score }: ProductOrder, paging: { page: number; limit: number }) => {
  // _id last: products with equal values keep one order, so none repeats on the next page. It goes
  // the way of the field before it, so one index serves both directions.
  const order: Sort = { ...sort, _id: Object.values(sort).at(-1) ?? -1 };
  const skip = skipFor(paging);
  if (!score) return Product.find(filter).sort(order).skip(skip).limit(paging.limit);

  // The database scores and orders ids only; the page's products are then read as usual.
  const fields = Object.fromEntries(Object.keys(sort).filter((f) => f !== 'score').map((f) => [f, 1]));
  const rows: { _id: unknown }[] = await Product.aggregate([
    { $match: filter },
    { $project: { ...fields, score } },
    { $sort: order },
    { $skip: skip },
    { $limit: paging.limit },
  ] as PipelineStage[]);
  const found = new Map((await Product.find({ _id: { $in: rows.map((r) => r._id) } })).map((p) => [String(p._id), p]));
  return rows.flatMap((r) => found.get(String(r._id)) ?? []);
};

/** One page of products, with the total for the pager. */
export const listProductPage = async (filter: Filter, order: ProductOrder, { page, limit }: { page: number; limit: number }) => {
  const [products, total] = await Promise.all([findPage(filter, order, { page, limit }), Product.countDocuments(filter)]);
  return { products: products.map(productJson), total, page, limit, pages: Math.ceil(total / limit) };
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
          { $group: { _id: { $toLower: '$brand' }, name: { $first: '$brand' }, count: { $sum: 1 } } },
          { $sort: { count: -1, _id: 1 } },
          { $project: { _id: 0, name: 1, count: 1 } },
        ],
        categories: [others('category'), { $group: { _id: '$categoryId', n: { $sum: 1 } } }],
        price: [others('price'), { $group: { _id: null, min: { $min: '$price' }, max: { $max: '$price' } } }],
        ...counted('rating', RATINGS.map((r) => [r, { rating: { $gte: r } }])),
        ...counted('stock', Object.entries(STOCK)),
        ...counted('deal', Object.entries(DEALS)),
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
