import mongoose from 'mongoose';
import Product from '../models/Product.js';
import { productJson } from '../utils/modelJson.ts';

// Filtering, sorting and paging of product lists, shared by the shop (GET /api/products) and
// the category pages (GET /api/categories/.../products).

type Query = Record<string, unknown>;
type Sort = Record<string, 1 | -1>;

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The shop's sort names. */
export const SORTS: Record<string, Sort> = {
  price_asc: { price: 1 },
  price_desc: { price: -1 },
  rating: { rating: -1, reviews: -1 },
  newest: { createdAt: -1 },
  popular: { sold: -1 },
};

/** sortBy=...&sortOrder=asc|desc */
const SORT_FIELDS: Record<string, string[]> = {
  price: ['price'],
  newest: ['createdAt'],
  popularity: ['sold'],
  rating: ['rating', 'reviews'],
};

const MAX_BRANDS = 30;
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/**
 * Reads minPrice, maxPrice, brand, rating and inStock. `error` describes the first problem.
 * brand may be repeated (brand=Apple&brand=Samsung) or a comma-separated list.
 */
export const parseProductFilters = (q: Query): { filter: Record<string, unknown>; error?: string } => {
  const filter: Record<string, unknown> = {};

  const price: { $gte?: number; $lte?: number } = {};
  for (const [param, op] of [['minPrice', '$gte'], ['maxPrice', '$lte']] as const) {
    const raw = text(q[param]);
    if (!raw) continue;
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) return { filter, error: `${param} must be a number, 0 or more` };
    price[op] = n;
  }
  if (price.$gte !== undefined && price.$lte !== undefined && price.$gte > price.$lte) {
    return { filter, error: 'minPrice can’t be higher than maxPrice' };
  }
  if (Object.keys(price).length) filter.price = price;

  // A single value is tried whole as well, for a brand name that contains a comma.
  const list = Array.isArray(q.brand) ? q.brand.map(text) : [text(q.brand), ...text(q.brand).split(',').map((b) => b.trim())];
  const brands = [...new Set(list.filter(Boolean))].slice(0, MAX_BRANDS);
  if (brands.length) filter.brand = { $in: brands.map((b) => new RegExp(`^${escapeRegex(b.slice(0, 40))}$`, 'i')) };

  const rating = text(q.rating);
  if (rating) {
    const n = Number(rating);
    if (!Number.isFinite(n) || n < 0 || n > 5) return { filter, error: 'rating must be a number from 0 to 5' };
    filter.rating = { $gte: n };
  }

  const inStock = text(q.inStock);
  if (inStock && inStock !== 'true' && inStock !== 'false') return { filter, error: 'inStock must be true or false' };
  if (inStock === 'true') {
    filter.stock = { $gt: 0 };
    filter.availability = { $nin: ['coming_soon', 'discontinued'] };
  }

  return { filter };
};

/** Reads sortBy + sortOrder. `sort` is undefined when neither was sent. */
export const parseSort = (q: Query): { sort?: Sort; error?: string } => {
  const by = text(q.sortBy);
  const order = text(q.sortOrder);
  if (order && order !== 'asc' && order !== 'desc') return { error: 'sortOrder must be asc or desc' };
  if (!by) return {};
  const fields = Object.hasOwn(SORT_FIELDS, by) ? SORT_FIELDS[by] : undefined;
  if (!fields) return { error: `sortBy must be one of: ${Object.keys(SORT_FIELDS).join(', ')}` };
  // Cheapest first for prices; newest / best first for the rest.
  const direction = (order || (by === 'price' ? 'asc' : 'desc')) === 'asc' ? 1 : -1;
  return { sort: Object.fromEntries(fields.map((f) => [f, direction])) as Sort };
};

/** One page of products, with the total for the pager. */
export const listProductPage = async (filter: Record<string, unknown>, sort: Sort, q: Query, defaultLimit: number) => {
  const limit = Math.floor(Math.min(Math.max(Number(q.limit) || defaultLimit, 1), 100));
  const page = Math.floor(Math.min(Math.max(Number(q.page) || 1, 1), 10_000));
  const [products, total] = await Promise.all([
    Product.find(filter)
      // _id last: products with equal values keep one order, so none repeats on the next page.
      .sort({ ...sort, _id: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Product.countDocuments(filter),
  ]);
  return { products: products.map(productJson), total, page, limit, pages: Math.ceil(total / limit) };
};

/** What the filter panel offers for a set of products: brands with counts, and the price range. */
export const productFacets = async (categoryIds: mongoose.Types.ObjectId[], base: Record<string, unknown>) => {
  const rows: { name: string; count: number; min: number; max: number }[] = await Product.aggregate([
    { $match: { ...base, categoryId: { $in: categoryIds } } },
    // "Apple" and "apple" are one brand.
    { $group: { _id: { $toLower: '$brand' }, name: { $first: '$brand' }, count: { $sum: 1 }, min: { $min: '$price' }, max: { $max: '$price' } } },
    { $sort: { count: -1, _id: 1 } },
  ]);
  return {
    brands: rows.map(({ name, count }) => ({ name, count })),
    price: rows.length ? { min: Math.min(...rows.map((r) => r.min)), max: Math.max(...rows.map((r) => r.max)) } : null,
  };
};
