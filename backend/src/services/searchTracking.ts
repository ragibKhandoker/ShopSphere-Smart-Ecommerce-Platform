// Recording what searches find, for failed-search analytics (docs/PRODUCT_DISCOVERY_ANALYTICS.md).
//
// The page only says what was searched for and with which filters; the result count is worked out here, with the same
// rules as the shop's product list (GET /api/v1/products), so a page can't make a search look failed or successful.
// A search is FAILED when the search together with its filters finds no listed product. Nobody clicking a result
// doesn't make it failed. Each searcher's same search with the same filters counts once a day.
import type { SearchResultFilters } from '@shopsphere/shared';
import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { searchEventDays } from '../config/discoveryConfig.ts';
import Product, { LISTED } from '../models/Product.js';
import SearchClaim from '../models/SearchClaim.ts';
import SearchEvent from '../models/SearchEvent.ts';
import { DAY_MS } from '../utils/days.ts';
import { normalizeKeyword } from '../utils/searchKeyword.ts';
import type { Visitor } from '../utils/visitor.ts';
import type { ProductFilterQuery } from '../validators/productValidator.ts';
import { loadCategoryTree, type CategoryNode, type CategoryTree } from './categoryTree.ts';
import { productFilter, productSearch } from './productListing.ts';

/** Guests of one network counted for one search per day (as popular searches: services/popularSearches.ts). */
const MAX_GUESTS_PER_NETWORK = 10;

const isDuplicate = (err: unknown) => (err as { code?: unknown } | null)?.code === 11000;
const hash = (text: string) => crypto.createHash('sha256').update(text).digest('base64url');

// ---------- Personal details are never stored ----------

const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/;
/** 7 digits or more, spaces, dots and dashes between them allowed: a phone, card or account number. */
const LONG_NUMBER_RE = /(?:\+?\d[\s.-]?){7,}/;
const LINK_RE = /https?:\/\/|www\./i;

/** True for a search that may be someone's personal details rather than a product. */
export const looksPersonal = (query: string) => EMAIL_RE.test(query) || LONG_NUMBER_RE.test(query) || LINK_RE.test(query);

// ---------- The category a search is about ----------

const words = (text: string) => normalizeKeyword(text).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);

/**
 * The category the search was filtered by; without one, the most specific visible category one of whose name's words
 * starts with a word of the search ("phone case" → Phones). null when none fits.
 */
export const categoryOfSearch = (tree: CategoryTree, normalizedQuery: string, slugs: string[] = []): CategoryNode | null => {
  const filtered = slugs.map((s) => tree.bySlug.get(s)).find(Boolean);
  if (filtered) return filtered;
  const searched = words(normalizedQuery);
  if (!searched.length) return null;
  let best: CategoryNode | null = null;
  for (const node of tree.all) {
    if (!node.visible) continue;
    const name = words(node.name);
    if (searched.some((w) => name.some((n) => n.startsWith(w) || w.startsWith(n))) && (!best || node.level > best.level)) best = node;
  }
  return best;
};

// ---------- Recording ----------

/** The filters as the product list reads them; the rest of its query isn't used for counting. */
const asListQuery = (f: SearchResultFilters): ProductFilterQuery =>
  ({
    category: f.category ?? [],
    brand: f.brand ?? [],
    minPrice: f.minPrice,
    maxPrice: f.maxPrice,
    rating: f.rating,
    stock: f.stock ?? [],
    deal: f.deal ?? [],
    page: 1,
    limit: 1,
  }) as unknown as ProductFilterQuery;

/** Only the filters in use, in a fixed order: two pages sending the same filters store the same thing. */
const usedFilters = (f: SearchResultFilters): SearchResultFilters | undefined => {
  const out: SearchResultFilters = {};
  const list = <T extends string>(v?: T[]) => (v?.length ? [...new Set(v)].sort() : undefined);
  if (list(f.category)) out.category = list(f.category);
  if (list(f.brand)) out.brand = list(f.brand);
  if (f.minPrice !== undefined) out.minPrice = f.minPrice;
  if (f.maxPrice !== undefined) out.maxPrice = f.maxPrice;
  if (f.rating !== undefined) out.rating = f.rating;
  if (list(f.stock)) out.stock = list(f.stock);
  if (list(f.deal)) out.deal = list(f.deal);
  return Object.keys(out).length ? out : undefined;
};

/** How many listed products the search with these filters finds, as the shop's list would count them. */
const resultFilter = (tree: CategoryTree, keyword: string, filters: SearchResultFilters) =>
  productFilter({ $and: [LISTED, productSearch(keyword, tree).filter] }, asListQuery(filters), tree);

export const countResults = (tree: CategoryTree, keyword: string, filters: SearchResultFilters) => Product.countDocuments(resultFilter(tree, keyword, filters));

/** Shops whose listed products a search names: at most this many are kept with it. */
const MAX_SHOPS = 20;

/**
 * What the search finds WITHOUT its filters: the shops of those products, and the category of the best-selling one.
 * A search that names a shop's products is related to that shop even when its filters (a price, another category) left
 * them out; that is how a seller learns that shoppers looked for their product and didn't see it.
 */
const namedProducts = async (tree: CategoryTree, keyword: string) => {
  const match = { $and: [LISTED, productSearch(keyword, tree).filter] };
  const [shops, top] = await Promise.all([
    Product.aggregate<{ _id: mongoose.Types.ObjectId }>([{ $match: match }, { $group: { _id: '$seller' } }, { $match: { _id: { $ne: null } } }, { $limit: MAX_SHOPS }]),
    Product.findOne(match).sort({ sold: -1, _id: 1 }).select('categoryId').lean<{ categoryId?: unknown }>(),
  ]);
  return { sellers: shops.map((r) => r._id), category: top?.categoryId ? (tree.byId.get(String(top.categoryId)) ?? null) : null };
};

/** True the first time today that this searcher makes this search with these filters. */
const claim = async ({ visitor, network }: Visitor, key: string) => {
  const normalizedKeyword = `results:${key}`;
  if (network && (await SearchClaim.countDocuments({ network, normalizedKeyword }).limit(MAX_GUESTS_PER_NETWORK)) >= MAX_GUESTS_PER_NETWORK) {
    return false;
  }
  try {
    await SearchClaim.create({ visitor, network, normalizedKeyword });
    return true;
  } catch (err) {
    if (isDuplicate(err)) return false;
    throw err;
  }
};

export interface SearchContext {
  who: Visitor;
  signedIn: boolean;
  platform: 'desktop' | 'mobile' | 'tablet';
}

/**
 * Records one search's outcome. Returns what was stored ('successful' or 'failed'), or null when it wasn't counted
 * (a repeat today, personal-looking, or too many from one network). Never throws: a statistic mustn't break searching.
 */
export const recordSearchResult = async (keyword: string, rawFilters: SearchResultFilters, { who, signedIn, platform }: SearchContext, at = new Date()) => {
  try {
    const normalizedQuery = normalizeKeyword(keyword);
    if (normalizedQuery.length < 2 || looksPersonal(normalizedQuery)) return null;
    const filters = usedFilters(rawFilters);
    if (!(await claim(who, hash(`${normalizedQuery}|${JSON.stringify(filters ?? {})}`)))) return null;
    const tree = await loadCategoryTree();
    const [resultCount, named] = await Promise.all([countResults(tree, keyword, filters ?? {}), namedProducts(tree, keyword)]);
    const status = resultCount > 0 ? 'successful' : 'failed';
    await SearchEvent.create({
      query: keyword.trim().slice(0, 80),
      normalizedQuery: normalizedQuery.slice(0, 80),
      searcher: who.visitor,
      signedIn,
      at,
      resultCount,
      status,
      filters,
      // The category filtered by; else that of what the words find; else one whose name the search contains.
      category: (filters?.category?.length ? categoryOfSearch(tree, normalizedQuery, filters.category) : (named.category ?? categoryOfSearch(tree, normalizedQuery)))?._id ?? null,
      sellers: named.sellers,
      brands: filters?.brand?.map((b) => b.toLowerCase()),
      platform,
      expiresAt: new Date(at.getTime() + searchEventDays() * DAY_MS),
    });
    return status;
  } catch (err) {
    console.error('[search-tracking] Not counted:', (err as Error).message);
    return null;
  }
};
