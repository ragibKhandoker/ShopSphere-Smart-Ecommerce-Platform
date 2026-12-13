import type { ProductSort } from '@shopsphere/shared';
import type mongoose from 'mongoose';
import Product from '../models/Product.js';
import { productJson } from '../utils/modelJson.ts';
import { skipFor } from '../validators/commonValidator.ts';
import type { ProductFilterQuery } from '../validators/productValidator.ts';

// Filtering, sorting and paging of product lists, shared by the shop (GET /api/products) and
// the category pages (GET /api/categories/.../products).

type Sort = Record<string, 1 | -1>;

export const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The shop's sort names. */
export const SORTS: Record<ProductSort, Sort> = {
  price_asc: { price: 1 },
  price_desc: { price: -1 },
  rating: { rating: -1, reviews: -1 },
  newest: { createdAt: -1 },
  popular: { sold: -1 },
};

/** sortBy=...&sortOrder=asc|desc */
const SORT_FIELDS: Record<NonNullable<ProductFilterQuery['sortBy']>, string[]> = {
  price: ['price'],
  newest: ['createdAt'],
  popularity: ['sold'],
  rating: ['rating', 'reviews'],
};

/** The database filter for minPrice, maxPrice, brand, rating and inStock. */
export const productFilter = ({ minPrice, maxPrice, brand, rating, inStock }: ProductFilterQuery): Record<string, unknown> => ({
  ...((minPrice !== undefined || maxPrice !== undefined) && {
    price: { ...(minPrice !== undefined && { $gte: minPrice }), ...(maxPrice !== undefined && { $lte: maxPrice }) },
  }),
  ...(brand.length && { brand: { $in: brand.map((b) => new RegExp(`^${escapeRegex(b.slice(0, 40))}$`, 'i')) } }),
  ...(rating !== undefined && { rating: { $gte: rating } }),
  ...(inStock && { stock: { $gt: 0 }, availability: { $nin: ['coming_soon', 'discontinued'] } }),
});

/** The sorting for sortBy + sortOrder; undefined when no sortBy was sent. */
export const productSort = ({ sortBy, sortOrder }: ProductFilterQuery): Sort | undefined => {
  if (!sortBy) return undefined;
  // Cheapest first for prices; newest / best first for the rest.
  const direction = (sortOrder ?? (sortBy === 'price' ? 'asc' : 'desc')) === 'asc' ? 1 : -1;
  return Object.fromEntries(SORT_FIELDS[sortBy].map((f) => [f, direction]));
};

/** One page of products, with the total for the pager. */
export const listProductPage = async (filter: Record<string, unknown>, sort: Sort, { page, limit }: { page: number; limit: number }) => {
  const [products, total] = await Promise.all([
    Product.find(filter)
      // _id last: products with equal values keep one order, so none repeats on the next page.
      .sort({ ...sort, _id: -1 })
      .skip(skipFor({ page, limit }))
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
