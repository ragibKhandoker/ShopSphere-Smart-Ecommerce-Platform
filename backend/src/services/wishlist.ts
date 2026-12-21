// Reading and changing wishlists. `userId` always comes from the verified access token
// (authMiddleware), never from the request's body or URL.
import type { WishlistItem, WishlistItemStatus, WishlistPageData } from '@shopsphere/shared';
import mongoose, { type PipelineStage } from 'mongoose';
import Product, { LIVE } from '../models/Product.js';
import Wishlist, { MAX_WISHLIST_ITEMS } from '../models/Wishlist.ts';
import type { BeforeJson } from '../utils/apiResponse.ts';
// Customer-facing: with the campaign price while a campaign runs (docs/CAMPAIGNS.md).
import { shopProductJson as productJson } from './campaignPricing.ts';
import { priceDropOf, runsLow } from './customerAlerts.ts';
import type { WISHLIST_SORT_NAMES } from '../validators/wishlistValidator.ts';

const oid = (id: string) => new mongoose.Types.ObjectId(id);

/** sortBy -> its natural direction. */
export const WISHLIST_SORTS: Record<(typeof WISHLIST_SORT_NAMES)[number], 1 | -1> = { addedAt: -1, name: 1, price: 1, discount: -1, rating: -1 };

/** The ids a user has saved, newest first. Products deleted since are dropped from the wishlist. */
export const savedProductIds = async (userId: string): Promise<string[]> => {
  const wishlist = await Wishlist.findOne({ userId }).lean();
  if (!wishlist?.items.length) return [];
  const ids = wishlist.items.map((i) => i.productId);
  const found = await Product.find({ _id: { $in: ids } }).select('_id').lean();
  const exists = new Set(found.map((p) => String(p._id)));
  const gone = ids.filter((id) => !exists.has(String(id)));
  if (gone.length) await Wishlist.updateOne({ userId }, { $pull: { items: { productId: { $in: gone } } } });
  return ids.map(String).filter((id) => exists.has(id)).reverse();
};

export const isSaved = async (userId: string, productId: string) =>
  Boolean(await Wishlist.exists({ userId, 'items.productId': productId })) && Boolean(await Product.exists({ _id: productId }));

/**
 * Saves products that aren't in the wishlist yet, in the order given. It is one atomic update, so
 * two requests at the same moment can't save a product twice or go past the limit.
 * Products that are off sale or don't exist are skipped. Returns how many were added.
 */
export const addProducts = async (userId: string, productIds: string[]) => {
  const wanted = [...new Set(productIds)];
  const live = new Set((await Product.find({ _id: { $in: wanted }, ...LIVE }).select('_id').lean()).map((p) => String(p._id)));
  const ids = wanted.filter((id) => live.has(id));
  if (!ids.length) return { added: 0, addedIds: [] as string[], skipped: wanted.length, full: false };

  // Make sure the wishlist exists. Two first saves at once: one insert loses, which is fine.
  await Wishlist.updateOne({ userId }, { $setOnInsert: { items: [] } }, { upsert: true }).catch((err) => {
    if (err?.code !== 11000) throw err;
  });

  const now = Date.now();
  // A millisecond apart, so "recently added" keeps their order.
  const fresh = ids.map((id, i) => ({ productId: oid(id), addedAt: new Date(now + i) }));
  const before = await Wishlist.findOneAndUpdate(
    { userId },
    [
      {
        $set: {
          items: {
            $slice: [
              {
                $concatArrays: [
                  '$items',
                  { $filter: { input: { $literal: fresh }, cond: { $not: { $in: ['$$this.productId', '$items.productId'] } } } },
                ],
              },
              MAX_WISHLIST_ITEMS,
            ],
          },
          updatedAt: new Date(),
        },
      },
    ],
    { updatePipeline: true, returnDocument: 'before' },
  ).lean();

  const had = new Set((before?.items ?? []).map((i) => String(i.productId)));
  const missing = ids.filter((id) => !had.has(id)).length;
  const added = Math.min(missing, Math.max(0, MAX_WISHLIST_ITEMS - had.size));
  // The new ones are appended in order and the list is cut at the limit: the first `added` of them made it.
  const addedIds = ids.filter((id) => !had.has(id)).slice(0, added);
  return { added, addedIds, skipped: wanted.length - ids.length, full: added < missing };
};

/** Returns whether it was there. */
export const removeProduct = async (userId: string, productId: string) =>
  (await Wishlist.updateOne({ userId, 'items.productId': productId }, { $pull: { items: { productId } } })).modifiedCount > 0;

/** Returns the ids that were in it. */
export const clearWishlist = async (userId: string) => {
  const before = await Wishlist.findOneAndUpdate({ userId }, { $set: { items: [] } }, { returnDocument: 'before' }).select('items.productId').lean();
  return (before?.items ?? []).map((i) => String(i.productId));
};

/** A product was deleted: take it out of everyone's wishlist. */
export const forgetProduct = (productId: mongoose.Types.ObjectId) =>
  Wishlist.updateMany({ 'items.productId': productId }, { $pull: { items: { productId } } });

/** unavailable: taken off sale (draft, archived, seller not approved). */
export const statusOf = (p: { isActive?: boolean; status?: string; availability?: string; stock?: number }): WishlistItemStatus => {
  if (p.isActive === false || p.status === 'draft' || p.status === 'archived') return 'unavailable';
  if (p.availability === 'coming_soon' || p.availability === 'discontinued') return p.availability;
  return (p.stock ?? 0) > 0 ? 'available' : 'out_of_stock';
};

/** One page of the wishlist, sorted by the products' current details. Two queries, whatever its size. */
export const wishlistPage = async (
  userId: string,
  { sortBy, direction, page, limit }: { sortBy: string; direction: 1 | -1; page: number; limit: number },
): Promise<BeforeJson<WishlistPageData>> => {
  const isNumber = (field: string) => ({ $in: [{ $type: field }, ['int', 'long', 'double', 'decimal']] });
  // What each option sorts by. null (no price, no rating, or off sale) always comes last.
  const values: Record<string, unknown> = {
    addedAt: '$items.addedAt',
    name: '$p.title',
    price: { $cond: [isNumber('$p.price'), '$p.price', null] },
    discount: {
      $cond: [
        { $and: [isNumber('$p.price'), isNumber('$p.oldPrice'), { $gt: ['$p.oldPrice', '$p.price'] }] },
        { $divide: [{ $subtract: ['$p.oldPrice', '$p.price'] }, '$p.oldPrice'] },
        0,
      ],
    },
    rating: { $cond: [{ $gt: ['$p.rating', 0] }, '$p.rating', null] },
  };
  const always = sortBy === 'addedAt' || sortBy === 'name';
  const offSale = { $or: [{ $eq: ['$p.isActive', false] }, { $in: ['$p.status', ['draft', 'archived']] }] };

  const pipeline: PipelineStage[] = [
    { $match: { userId: oid(userId) } },
    { $unwind: '$items' },
    {
      $lookup: {
        from: Product.collection.name,
        localField: 'items.productId',
        foreignField: '_id',
        pipeline: [{ $project: { title: 1, price: 1, oldPrice: 1, rating: 1, reviews: 1, isActive: 1, status: 1 } }],
        as: 'p',
      },
    },
    { $unwind: '$p' }, // a deleted product has none, and is left out
    {
      $project: {
        productId: '$items.productId',
        addedAt: '$items.addedAt',
        reviews: '$p.reviews',
        value: always ? values[sortBy] : { $cond: [offSale, null, values[sortBy]] },
      },
    },
    { $set: { last: { $cond: [{ $eq: ['$value', null] }, 1, 0] } } },
    // Equal values: newest saved first, then by id, so no item repeats on the next page.
    { $sort: { last: 1, value: direction, ...(sortBy === 'rating' && { reviews: -1 }), addedAt: -1, productId: 1 } },
    { $facet: { rows: [{ $skip: (page - 1) * limit }, { $limit: limit }], total: [{ $count: 'n' }] } },
  ];
  // Names in alphabetical order, whatever their capitals.
  const [result] = await Wishlist.aggregate(pipeline).collation({ locale: 'en', strength: 2, numericOrdering: true });
  const rows = result.rows as { productId: mongoose.Types.ObjectId; addedAt: Date }[];
  const total: number = result.total[0]?.n ?? 0;

  const products = new Map((await Product.find({ _id: { $in: rows.map((r) => r.productId) } }).select('+customerAlert')).map((p) => [String(p._id), p]));
  const items = rows.flatMap(({ productId, addedAt }): BeforeJson<WishlistItem>[] => {
    const product = products.get(String(productId));
    if (!product) return []; // deleted between the two queries
    const status = statusOf(product as Parameters<typeof statusOf>[0]);
    if (status !== 'unavailable') {
      const json = productJson(product);
      return [{ product: json, addedAt, status, priceDrop: priceDropOf(product, json.price, addedAt), lowStock: status === 'available' && runsLow(product as never) }];
    }
    // Off sale: enough to recognise it. Its other details are the shop's business now.
    const { id, title, brand, image } = product;
    return [{ product: { id, title, brand, image: image ?? '' }, addedAt, status, priceDrop: null, lowStock: false }];
  });
  return { items, total, page, limit, pages: Math.ceil(total / limit) };
};
