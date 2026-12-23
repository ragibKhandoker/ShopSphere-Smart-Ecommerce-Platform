// What the database knows about a listing, for the moderation engine (docs/LISTING_MODERATION.md): the category path,
// the seller's other listings in that category (duplicates), other sellers' identical descriptions, the category's
// median price. A few small, indexed queries per check.

import crypto from 'node:crypto';
import mongoose from 'mongoose';
import ListingModeration from '../../models/ListingModeration.ts';
import Product, { LISTED } from '../../models/Product.js';
import { loadCategoryTree } from '../categoryTree.ts';
import type { EngineContext, ListingInput, SimilarListing } from './engine.ts';
import { fieldText } from './engine.ts';
import { plainText } from './normalize.ts';

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

/** The long description, normalised: listings with the same hash have the same description. '' for short ones. */
export const descriptionHash = (l: ListingInput) => {
  const text = plainText(fieldText(l, 'description')).replace(/[^\p{L}\p{N} ]/gu, '');
  return text.length >= 200 ? sha(text) : '';
};

/** Everything the AI text check reads: the same hash means the provider's earlier answer still holds. */
export const textHash = (l: ListingInput) =>
  sha(JSON.stringify([l.title, l.brand, l.category, l.shortDescription, l.description, l.highlights, l.tags].map((v) => (Array.isArray(v) ? v.map(plainText) : plainText(String(v))))));

/** The photos checked: the same hash means the photo check needn't run again. */
export const imageHash = (l: ListingInput) => sha(l.images.map((i) => i.url).join('\n'));

const MEDIAN_MS = 10 * 60_000;
const medians = new Map<string, { at: number; value: number | null }>();

const categoryMedian = async (categoryId: unknown, exceptId: unknown) => {
  if (!categoryId) return null;
  const key = String(categoryId);
  const hit = medians.get(key);
  if (hit && Date.now() - hit.at < MEDIAN_MS) return hit.value;
  const filter = { ...LISTED, categoryId, _id: { $ne: exceptId }, price: { $gt: 0 } };
  const count = await Product.countDocuments(filter);
  let value: number | null = null;
  if (count >= 10) {
    const [mid] = (await Product.find(filter).sort({ price: 1 }).skip(Math.floor(count / 2)).limit(1).select('price').lean()) as unknown as { price: number }[];
    value = mid?.price ?? null;
  }
  if (medians.size > 500) medians.clear();
  medians.set(key, { at: Date.now(), value });
  return value;
};

export const clearMedianCache = () => medians.clear();

export interface ContextInput {
  productId: mongoose.Types.ObjectId | string;
  sellerId: mongoose.Types.ObjectId | string | null;
  categoryId: unknown;
}

export const buildContext = async (l: ListingInput, { productId, sellerId, categoryId }: ContextInput): Promise<EngineContext> => {
  const tree = await loadCategoryTree();
  const node = tree.bySlug.get(l.category);
  const categoryPath = node ? [...node.ancestors.map((a) => a.slug), node.slug] : [l.category];
  const hash = descriptionHash(l);
  const [similar, copiedCount, median] = await Promise.all([
    sellerId
      ? (Product.find({ seller: sellerId, _id: { $ne: productId }, category: l.category, status: { $ne: 'archived' } })
          .select('title description shortDescription brand category sku')
          .sort({ createdAt: -1 })
          .limit(300)
          .lean() as unknown as Promise<{ _id: unknown; title: string; description?: string; shortDescription?: string; brand?: string; category: string; sku?: string }[]>)
      : Promise.resolve([]),
    hash ? ListingModeration.countDocuments({ descriptionHash: hash, product: { $ne: productId }, ...(sellerId && { seller: { $ne: sellerId } }) }) : Promise.resolve(0),
    categoryMedian(categoryId ?? node?._id, productId),
  ]);
  const sellerListings: SimilarListing[] = similar.map((p) => ({
    id: String(p._id),
    title: p.title,
    description: [p.shortDescription, p.description].filter(Boolean).join('\n'),
    brand: p.brand ?? '',
    category: p.category,
    sku: p.sku ?? '',
  }));
  return { categoryPath, sellerListings, copiedCount, categoryMedian: median };
};
