// Which searches are popular, worked out from real searches only (docs/SEARCH.md).
//
// trendScore: each counted search is worth 2^(its time / HALF_LIFE), so one made today weighs twice as much
// as one from HALF_LIFE ago, and the order never has to be worked out again as time passes. Those numbers
// get far too big to store, so the score is the base-2 logarithm of their sum. Searches from the same days
// rank simply by how many there are.
import type { PopularSearch } from '@shopsphere/shared';
import Product, { LISTED } from '../models/Product.js';
import SearchAnalytics from '../models/SearchAnalytics.ts';
import SearchClaim from '../models/SearchClaim.ts';
import { normalizeKeyword } from '../utils/searchKeyword.ts';
import type { SearchVisitor } from '../utils/searchVisitor.ts';
import { loadCategoryTree, type CategoryTree } from './categoryTree.ts';
import { productSearch } from './productListing.ts';

const HALF_LIFE_MS = 14 * 86_400_000;
export const MAX_POPULAR = 10;
/** More than are shown: some may find nothing any more. */
const CANDIDATES = 25;
/** Guests of one network (a household, a mobile operator's shared address) counted for one term per day. */
const MAX_GUESTS_PER_NETWORK = 10;

const isDuplicate = (err: unknown) => (err as { code?: unknown } | null)?.code === 11000;

const findsProducts = async (keyword: string, tree: CategoryTree) =>
  Boolean(await Product.exists({ $and: [LISTED, productSearch(keyword, tree).filter] }));

/** True the first time today that this visitor searches for this. */
const claim = async ({ visitor, network }: SearchVisitor, normalizedKeyword: string) => {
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

/** Adds one search to a term, in one atomic update. `at` is only given by tests. */
export const addSearch = async (keyword: string, at = new Date()) => {
  const normalizedKeyword = normalizeKeyword(keyword);
  const worth = at.getTime() / HALF_LIFE_MS;
  // log2(2^a + 2^b) = max + log2(1 + 2^-difference), so 2^a itself is never worked out.
  const difference = { $abs: { $subtract: ['$trendScore', worth] } };
  const sum = {
    $add: [{ $max: ['$trendScore', worth] }, { $log: [{ $add: [1, { $pow: [2, { $multiply: [-1, difference] }] }] }, 2] }],
  };
  const write = () =>
    SearchAnalytics.updateOne(
      { normalizedKeyword },
      [
        {
          $set: {
            // $literal: a term like "$price" is a text here, not a field.
            keyword: { $ifNull: ['$keyword', { $literal: keyword }] },
            searchCount: { $add: [{ $ifNull: ['$searchCount', 0] }, 1] },
            trendScore: { $ifNull: [sum, worth] }, // a new term has none yet: null
            lastSearchedAt: { $max: ['$lastSearchedAt', at] },
            createdAt: { $ifNull: ['$createdAt', at] },
            updatedAt: at,
          },
        },
      ],
      { upsert: true, updatePipeline: true, timestamps: false },
    );
  // Two people searching for a new term at once: one insert loses, and is added to the other the second time.
  await write().catch((err) => {
    if (!isDuplicate(err)) throw err;
    return write();
  });
};

/**
 * Counts a search someone made: once a day per person, and only when it finds products, so that typing
 * mistakes, personal details and abuse never end up in a public list.
 */
export const countSearch = async (visitor: SearchVisitor, keyword: string) => {
  if (!(await claim(visitor, normalizeKeyword(keyword)))) return;
  if (await findsProducts(keyword, await loadCategoryTree())) await addSearch(keyword);
};

const readPopular = async (): Promise<PopularSearch[]> => {
  const [terms, tree] = await Promise.all([
    SearchAnalytics.find().sort({ trendScore: -1, searchCount: -1 }).limit(CANDIDATES).select('keyword').lean(),
    loadCategoryTree(),
  ]);
  // Its products may have been sold off or removed since.
  const useful = await Promise.all(terms.map((t) => findsProducts(t.keyword, tree)));
  return terms
    .filter((_, i) => useful[i])
    .slice(0, MAX_POPULAR)
    .map(({ keyword }) => ({ keyword }));
};

const cacheMs = () => {
  const seconds = Number(process.env.POPULAR_SEARCH_CACHE_SECONDS || 60);
  return (Number.isFinite(seconds) && seconds >= 0 ? seconds : 60) * 1000;
};

// Everyone gets the same list, so it is read once a minute at most. Visitors who come at the same moment
// wait for the same read.
let cached: { at: number; list: Promise<PopularSearch[]> } | null = null;

export const popularSearches = async (limit: number) => {
  if (!cached || Date.now() - cached.at >= cacheMs()) {
    const entry = { at: Date.now(), list: readPopular() };
    cached = entry;
    entry.list.catch(() => {
      if (cached === entry) cached = null; // try again next time
    });
  }
  return (await cached.list).slice(0, limit);
};
