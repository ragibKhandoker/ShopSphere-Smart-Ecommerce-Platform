import type {
  KeywordEngine,
  SearchMatchSource,
  SearchSuggestion,
  SemanticQueryHints,
  SemanticSearchFilters,
  SemanticSearchInfo,
  SemanticSearchMode,
  SemanticSearchResult,
  SemanticSuggestion,
  SemanticUnavailableReason,
} from '@shopsphere/shared';
import mongoose, { type PipelineStage } from 'mongoose';
import { semanticSearchConfig } from '../../config/semanticSearch.ts';
import Product, { LISTED } from '../../models/Product.js';
import { normalizeKeyword } from '../../utils/searchKeyword.ts';
import { shopProductJson } from '../campaignPricing.ts';
import { loadCategoryTree, visibleSubtree, type CategoryTree } from '../categoryTree.ts';
import { popularSearches } from '../popularSearches.ts';
import { escapeRegex, productSearch, PURCHASABLE } from '../productListing.ts';
import { queryEmbedding } from './queryEmbeddings.ts';
import { readQueryHints } from './queryHints.ts';
import { forgetIndexStates, searchIndexStates } from './searchIndexes.ts';
import { EmbeddingError, type Embedding, type SemanticReadiness } from './types.ts';

// The semantic search service (docs/SEMANTIC_SEARCH.md): hybrid search over products, by meaning and by words.
//
//   1. Filters said in words are read from the query (queryHints.ts); filters sent with the request win.
//   2. Meaning: the query's embedding (queryEmbeddings.ts, cached) is searched with Atlas $vectorSearch on the
//      product_embedding_index, filtered inside the index to products in the shop and the chosen filters. Products
//      below SEMANTIC_MIN_SCORE are left out: unrelated products never fill up a search.
//   3. Words: Atlas Search ($search, typo tolerant) on product_text_index when it is ready, else the shop's own
//      keyword search (productListing.ts productSearch), with the same filters.
//   4. Both lists are combined with Reciprocal Rank Fusion: score = Σ weight / (SEMANTIC_RRF_K + rank), plus
//      SEMANTIC_EXACT_NAME_WEIGHT for products whose name contains the whole query, so exact names stay on top.
//   5. The ranking is cached for SEMANTIC_RESULT_CACHE_SECONDS: the next pages, and the same search by others, cost
//      nothing. Only the page asked for is read from the database, with today's prices (campaigns included).
//
// Products are never compared in this server's memory: without Atlas Vector Search, meaning isn't used, and the
// answer says why (`search.semantic.reason`). mode=semantic then fails with 503 instead.

const QUERY_TIME_MS = 8000;
const RESULT_CACHE_SIZE = 500;

type Filter = Record<string, unknown>;

/** A filter ready for the database: categories as ids (with sub-categories), brands as stored names. */
interface ResolvedFilters {
  applied: SemanticSearchFilters;
  categoryIds: mongoose.Types.ObjectId[] | null;
  brands: string[] | null;
}

interface RankedRow {
  _id: mongoose.Types.ObjectId;
  title?: string;
  score: number;
}

interface Ranked {
  id: string;
  fused: number;
  semantic: number | null;
  keyword: number | null;
  matchedBy: SearchMatchSource[];
  exactName: boolean;
}

export interface SemanticSearchRequest {
  q: string;
  mode: SemanticSearchMode;
  page: number;
  limit: number;
  filters: SemanticSearchFilters;
  /** false: filters said in the query's words are read (and taken out of the text) but not applied. */
  useHints?: boolean;
}

export interface SemanticSearchAnswer {
  query: string;
  results: SemanticSearchResult[];
  total: number;
  page: number;
  limit: number;
  pages: number;
  filters: SemanticSearchFilters;
  hints: SemanticQueryHints;
  search: SemanticSearchInfo;
}

/** mode=semantic, and meaning can't be used now: the controller answers 503 SEMANTIC_SEARCH_UNAVAILABLE. */
export class SemanticUnavailableError extends Error {
  readonly reason: SemanticUnavailableReason;
  constructor(reason: SemanticUnavailableReason) {
    super(`Semantic search is unavailable: ${reason}`);
    this.name = 'SemanticUnavailableError';
    this.reason = reason;
  }
}

// ---------- Readiness ----------

/** Can a search use meaning now? Never throws. */
export const semanticReadiness = async (): Promise<SemanticReadiness> => {
  const config = semanticSearchConfig();
  if (!config.enabled) return { ready: false, reason: 'disabled' };
  if (!config.apiKey) return { ready: false, reason: 'not_configured' };
  const { vector } = await searchIndexStates();
  if (vector === 'unsupported') return { ready: false, reason: 'not_atlas' };
  if (vector !== 'ready') return { ready: false, reason: 'index_missing' };
  return { ready: true };
};

export const keywordEngine = async (): Promise<KeywordEngine> => ((await searchIndexStates()).text === 'ready' ? 'atlas_search' : 'regex');

// ---------- Filters ----------

/** Categories as ids with their visible sub-categories, brands as the names stored on products (any capitals). */
const resolveFilters = async (filters: SemanticSearchFilters, hints: SemanticQueryHints, tree: CategoryTree): Promise<ResolvedFilters> => {
  // What the request says wins over what the query's words say.
  const applied: SemanticSearchFilters = {
    ...(filters.category?.length && { category: filters.category }),
    ...(filters.brand?.length && { brand: filters.brand }),
    minPrice: filters.minPrice ?? hints.minPrice,
    maxPrice: filters.maxPrice ?? hints.maxPrice,
    ...((filters.inStock ?? hints.inStock) && { inStock: true }),
  };
  if (applied.minPrice === undefined) delete applied.minPrice;
  if (applied.maxPrice === undefined) delete applied.maxPrice;
  // "over 50k" from the words and maxPrice 30000 from the panel: the words give way.
  if (applied.minPrice !== undefined && applied.maxPrice !== undefined && applied.minPrice > applied.maxPrice) {
    if (filters.minPrice === undefined) delete applied.minPrice;
    else if (filters.maxPrice === undefined) delete applied.maxPrice;
  }

  let categoryIds: mongoose.Types.ObjectId[] | null = null;
  if (applied.category?.length) {
    const nodes = applied.category.map((slug) => tree.bySlug.get(slug)).filter((n) => n?.visible);
    categoryIds = nodes.flatMap((node) => visibleSubtree(node!).map((c) => new mongoose.Types.ObjectId(String(c._id))));
  }
  let brands: string[] | null = null;
  if (applied.brand?.length) {
    const wanted = applied.brand.map((b) => new RegExp(`^${escapeRegex(b.slice(0, 40))}$`, 'i'));
    brands = ((await Product.distinct('brand', { brand: { $in: wanted } })) as string[]).filter(Boolean);
  }
  return { applied, categoryIds, brands };
};

/** In MQL for $vectorSearch's filter: only $and, $in, $nin, $ne and ranges, on the index's filter fields. */
export const vectorFilter = ({ applied, categoryIds, brands }: ResolvedFilters): Filter => {
  const and: Filter[] = [
    { isActive: { $ne: false } },
    { status: { $nin: ['draft', 'archived'] } },
    { visibility: { $ne: 'unlisted' } },
  ];
  if (categoryIds) and.push({ categoryId: { $in: categoryIds } });
  if (brands) and.push({ brand: { $in: brands } });
  if (applied.minPrice !== undefined) and.push({ price: { $gte: applied.minPrice } });
  if (applied.maxPrice !== undefined) and.push({ price: { $lte: applied.maxPrice } });
  if (applied.inStock) and.push({ stock: { $gt: 0 } }, { availability: { $nin: ['coming_soon', 'discontinued'] } });
  return { $and: and };
};

/** The same filters as a $match, for the keyword search without Atlas Search. */
const matchFilter = ({ applied, categoryIds, brands }: ResolvedFilters): Filter[] => [
  LISTED,
  ...(categoryIds ? [{ categoryId: { $in: categoryIds } }] : []),
  ...(brands ? [{ brand: { $in: brands } }] : []),
  ...(applied.minPrice !== undefined || applied.maxPrice !== undefined
    ? [{ price: { ...(applied.minPrice !== undefined && { $gte: applied.minPrice }), ...(applied.maxPrice !== undefined && { $lte: applied.maxPrice }) } }]
    : []),
  ...(applied.inStock ? [PURCHASABLE] : []),
];

/** The same filters as Atlas Search operators (product_text_index maps these fields as tokens, numbers and ids). */
const searchFilter = ({ applied, categoryIds, brands }: ResolvedFilters) => {
  const filter: Filter[] = [];
  const mustNot: Filter[] = [
    { equals: { path: 'isActive', value: false } },
    { in: { path: 'status', value: ['draft', 'archived'] } },
    { equals: { path: 'visibility', value: 'unlisted' } },
  ];
  if (categoryIds) filter.push({ in: { path: 'categoryId', value: categoryIds } });
  if (brands) filter.push({ in: { path: 'brand', value: brands.map((b) => b.toLowerCase()) } });
  if (applied.minPrice !== undefined || applied.maxPrice !== undefined) {
    filter.push({ range: { path: 'price', ...(applied.minPrice !== undefined && { gte: applied.minPrice }), ...(applied.maxPrice !== undefined && { lte: applied.maxPrice }) } });
  }
  if (applied.inStock) {
    filter.push({ range: { path: 'stock', gt: 0 } });
    mustNot.push({ in: { path: 'availability', value: ['coming_soon', 'discontinued'] } });
  }
  return { filter, mustNot };
};

/** A filter that can't match anything (an unknown category or brand): no need to ask the database. */
const matchesNothing = ({ categoryIds, brands }: ResolvedFilters) => categoryIds?.length === 0 || brands?.length === 0;

// ---------- The two halves ----------

/** The $vectorSearch pipeline (exported for the tests: the in-memory database has no vector search). */
export const vectorPipeline = (embedding: Embedding, filters: ResolvedFilters, limit: number): PipelineStage[] => {
  const config = semanticSearchConfig();
  return [
    {
      $vectorSearch: {
        index: config.vectorIndex,
        path: 'embedding',
        queryVector: embedding,
        numCandidates: Math.min(10_000, Math.max(limit, limit * config.candidateMultiplier)),
        limit,
        filter: vectorFilter(filters),
      },
    },
    { $project: { _id: 1, title: 1, score: { $meta: 'vectorSearchScore' } } },
    { $match: { score: { $gte: config.minSemanticScore } } },
  ] as PipelineStage[];
};

const byMeaning = async (embedding: Embedding, filters: ResolvedFilters, limit: number): Promise<RankedRow[]> =>
  Product.aggregate<RankedRow>(vectorPipeline(embedding, filters, limit)).option({ maxTimeMS: QUERY_TIME_MS });

/** Atlas Search: the whole phrase in the name first, then words with a typo or two, in name, brand, tags, texts. */
export const textSearchPipeline = (text: string, filters: ResolvedFilters, limit: number): PipelineStage[] => {
  const { filter, mustNot } = searchFilter(filters);
  const fuzzy = (path: string | string[], boost: number, maxEdits: 1 | 2) => ({
    text: { query: text, path, fuzzy: { maxEdits, prefixLength: 1, maxExpansions: 50 }, score: { boost: { value: boost } } },
  });
  return [
    {
      $search: {
        index: semanticSearchConfig().textIndex,
        compound: {
          should: [
            { phrase: { query: text, path: 'title', score: { boost: { value: 10 } } } },
            fuzzy('title', 5, text.length > 5 ? 2 : 1),
            fuzzy('brand', 4, 1),
            fuzzy(['tags', 'subcategory'], 2, 1),
            fuzzy(['highlights', 'shortDescription'], 1, 1),
            { text: { query: text, path: 'description', score: { boost: { value: 0.5 } } } },
          ],
          minimumShouldMatch: 1,
          filter,
          mustNot,
        },
      },
    },
    { $limit: limit },
    { $project: { _id: 1, title: 1, score: { $meta: 'searchScore' } } },
  ] as PipelineStage[];
};

/** The shop's own keyword search (as on /shop?q=), when Atlas Search isn't ready. */
const byRegex = async (text: string, filters: ResolvedFilters, tree: CategoryTree, limit: number): Promise<RankedRow[]> => {
  const search = productSearch(text.slice(0, 80), tree);
  return Product.aggregate<RankedRow>([
    { $match: { $and: [...matchFilter(filters), search.filter] } },
    { $project: { _id: 1, title: 1, reviews: 1, score: search.score } },
    { $sort: { score: -1, reviews: -1, _id: 1 } },
    { $limit: limit },
  ] as PipelineStage[]).option({ maxTimeMS: QUERY_TIME_MS });
};

const byWords = async (text: string, filters: ResolvedFilters, tree: CategoryTree, limit: number): Promise<{ rows: RankedRow[]; engine: KeywordEngine }> => {
  if ((await keywordEngine()) === 'atlas_search') {
    try {
      const rows = await Product.aggregate<RankedRow>(textSearchPipeline(text, filters, limit)).option({ maxTimeMS: QUERY_TIME_MS });
      return { rows, engine: 'atlas_search' };
    } catch (err) {
      // The index was deleted or broke: the shop's own search, and look at the indexes again.
      console.error('[semantic] Atlas Search failed, using the keyword search:', (err as Error).message);
      forgetIndexStates();
    }
  }
  return { rows: await byRegex(text, filters, tree, limit), engine: 'regex' };
};

// ---------- Ranking ----------

/** Reciprocal Rank Fusion of the two lists, best first. Ties: found by both, then by meaning, then by id. */
export const fuseRankings = (semantic: RankedRow[], keyword: RankedRow[], query: string): Ranked[] => {
  const config = semanticSearchConfig();
  const wanted = normalizeKeyword(query);
  const all = new Map<string, Ranked>();
  const entry = (row: RankedRow) => {
    const id = String(row._id);
    let item = all.get(id);
    if (!item) {
      const exactName = wanted.length >= 2 && normalizeKeyword(row.title ?? '').includes(wanted);
      item = { id, fused: exactName ? config.exactNameWeight / (config.rrfK + 1) : 0, semantic: null, keyword: null, matchedBy: [], exactName };
      all.set(id, item);
    }
    return item;
  };
  semantic.forEach((row, rank) => {
    const item = entry(row);
    item.semantic = row.score;
    item.matchedBy.push('semantic');
    item.fused += config.semanticWeight / (config.rrfK + rank + 1);
  });
  keyword.forEach((row, rank) => {
    const item = entry(row);
    item.keyword = row.score;
    item.matchedBy.push('keyword');
    item.fused += config.keywordWeight / (config.rrfK + rank + 1);
  });
  return [...all.values()].sort(
    (a, b) => b.fused - a.fused || b.matchedBy.length - a.matchedBy.length || (b.semantic ?? 0) - (a.semantic ?? 0) || a.id.localeCompare(b.id),
  );
};

// ---------- Cache ----------

interface CachedRanking {
  at: number;
  ranked: Ranked[];
  info: Omit<SemanticSearchInfo, 'cached' | 'tookMs'>;
}

const rankings = new Map<string, CachedRanking>();

const cachedRanking = (key: string) => {
  const hit = rankings.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at >= semanticSearchConfig().resultCacheSeconds * 1000) {
    rankings.delete(key);
    return null;
  }
  return hit;
};

const keepRanking = (key: string, value: CachedRanking) => {
  if (!semanticSearchConfig().resultCacheSeconds) return;
  rankings.delete(key);
  rankings.set(key, value);
  while (rankings.size > RESULT_CACHE_SIZE) rankings.delete(rankings.keys().next().value!);
};

/** After product changes that should show at once (tests, the setup script). Otherwise it runs out by itself. */
export const clearSemanticSearchCache = () => rankings.clear();

// ---------- Search ----------

const reasonOf = (err: unknown): SemanticUnavailableReason => (err instanceof EmbeddingError && err.code === 'RATE_LIMITED' ? 'busy' : 'embedding_failed');

/** The whole ranking of a search: meaning and/or words, combined. */
const rank = async (text: string, mode: SemanticSearchMode, filters: ResolvedFilters, tree: CategoryTree, signal?: AbortSignal) => {
  const config = semanticSearchConfig();
  const info: CachedRanking['info'] = { requestedMode: mode, mode, semantic: { used: false }, keywordEngine: 'regex', ranking: 'rrf' };
  if (matchesNothing(filters)) {
    info.keywordEngine = await keywordEngine();
    if (mode !== 'keyword') info.semantic = { used: true };
    return { ranked: [] as Ranked[], info };
  }

  let meaning: Promise<RankedRow[]> | null = null;
  if (mode !== 'keyword') {
    const readiness = await semanticReadiness();
    if (!readiness.ready) {
      if (mode === 'semantic') throw new SemanticUnavailableError(readiness.reason);
      info.semantic = { used: false, reason: readiness.reason };
    } else {
      meaning = queryEmbedding(text, { signal }).then(({ embedding }) => byMeaning(embedding, filters, config.maxResults));
    }
  }
  const words = mode === 'semantic' ? null : byWords(text, filters, tree, config.maxResults);

  let semanticRows: RankedRow[] = [];
  if (meaning) {
    try {
      semanticRows = await meaning;
      info.semantic = { used: true };
    } catch (err) {
      if (err instanceof EmbeddingError || (err as Error)?.name === 'MongoServerError') {
        const reason = err instanceof EmbeddingError ? reasonOf(err) : 'index_missing';
        if (!(err instanceof EmbeddingError)) {
          console.error('[semantic] vector search failed:', (err as Error).message);
          forgetIndexStates();
        } else if (err.code !== 'RATE_LIMITED') {
          console.error(`[semantic] query embedding failed: ${err.code}: ${err.message}`);
        }
        if (mode === 'semantic') throw new SemanticUnavailableError(reason);
        info.semantic = { used: false, reason };
      } else {
        throw err;
      }
    }
  }
  let keywordRows: RankedRow[] = [];
  if (words) {
    const found = await words;
    keywordRows = found.rows;
    info.keywordEngine = found.engine;
  } else {
    info.keywordEngine = await keywordEngine();
  }
  // What was really used: hybrid without meaning is a keyword search.
  info.mode = mode === 'hybrid' && !info.semantic.used ? 'keyword' : mode;
  return { ranked: fuseRankings(semanticRows, keywordRows, text), info };
};

/** One page of a search, with scores. Throws SemanticUnavailableError only for mode=semantic. */
export const semanticSearch = async ({ q, mode, page, limit, filters, useHints = true }: SemanticSearchRequest, { signal }: { signal?: AbortSignal } = {}): Promise<SemanticSearchAnswer> => {
  const started = Date.now();
  const read = readQueryHints(q);
  const tree = await loadCategoryTree();
  const resolved = await resolveFilters(filters, useHints ? read.hints : {}, tree);

  const key = JSON.stringify([mode, normalizeKeyword(read.text), resolved.applied]);
  let hit = cachedRanking(key);
  const cached = Boolean(hit);
  if (!hit) {
    const { ranked, info } = await rank(read.text, mode, resolved, tree, signal);
    hit = { at: Date.now(), ranked, info };
    // A degraded answer (meaning failed for a moment) isn't kept: the next search tries meaning again.
    if (info.semantic.used || mode === 'keyword' || info.semantic.reason === 'disabled' || info.semantic.reason === 'not_configured') keepRanking(key, hit);
  }

  const total = hit.ranked.length;
  const slice = hit.ranked.slice((page - 1) * limit, page * limit);
  const top = hit.ranked[0]?.fused || 1;
  // The page's products, with today's prices. One removed since the ranking was made is simply left out.
  const docs = slice.length ? await Product.find({ _id: { $in: slice.map((r) => r.id) }, ...LISTED }) : [];
  const byId = new Map(docs.map((doc) => [String(doc._id), doc]));
  const results: SemanticSearchResult[] = slice.flatMap((r) => {
    const doc = byId.get(r.id);
    if (!doc) return [];
    const round = (n: number | null) => (n === null ? null : Math.round(n * 10_000) / 10_000);
    return [
      {
        product: shopProductJson(doc) as unknown as SemanticSearchResult['product'],
        score: { relevance: round(r.fused / top)!, semantic: round(r.semantic), keyword: round(r.keyword), matchedBy: r.matchedBy, exactName: r.exactName },
      },
    ];
  });

  return {
    query: q,
    results,
    total,
    page,
    limit,
    pages: Math.ceil(total / limit),
    filters: resolved.applied,
    hints: useHints ? read.hints : {},
    search: { ...hit.info, cached, tookMs: Date.now() - started },
  };
};

// ---------- Suggestions ----------

const SUGGESTED_QUERIES = 6;
const SUGGESTED_PRODUCTS = 5;

/** A product as the search box shows it. */
const suggestionOf = (doc: InstanceType<typeof Product>, tree: CategoryTree): SearchSuggestion => {
  const { id, title, brand, price, oldPrice, discount, image, stock, availability } = shopProductJson(doc);
  const node = tree.byId.get(String(doc.categoryId));
  return { id, title, brand, categoryName: node?.visible ? node.name : '', price, ...(discount > 0 && { oldPrice }), discount, image, stock, availability };
};

/**
 * While typing (the shop debounces it): searches to suggest, and the best products. Products by meaning when the
 * query is long enough (SEMANTIC_SUGGEST_MIN_CHARS) and meaning can be used: the query embedding is cached and
 * counted in the same per-minute budget as searches; else by keywords. Never fails because of OpenAI.
 */
export const semanticSuggestions = async (q: string, { signal }: { signal?: AbortSignal } = {}) => {
  const config = semanticSearchConfig();
  const wanted = normalizeKeyword(q);
  const anywhere = new RegExp(`(^|\\s)${escapeRegex(wanted)}`);

  // Searches are suggested only from the popular ones (services/popularSearches.ts): counted once per person a day,
  // with consent, and only when they found products. Other visitors' raw queries are never shown: they may hold
  // personal details.
  const [popular, tree] = await Promise.all([popularSearches(10).catch(() => []), loadCategoryTree()]);
  const seen = new Set<string>([wanted]);
  const queries: SemanticSuggestion[] = [];
  const offer = (text: string, source: SemanticSuggestion['source']) => {
    const key = normalizeKeyword(text);
    if (seen.has(key) || queries.length >= SUGGESTED_QUERIES) return;
    seen.add(key);
    queries.push({ text, source });
  };
  for (const p of popular) if (anywhere.test(normalizeKeyword(p.keyword))) offer(p.keyword, 'popular');

  let ids: string[] = [];
  let semantic = false;
  if (wanted.length >= config.suggestMinChars && (await semanticReadiness()).ready) {
    try {
      const read = readQueryHints(q);
      const resolved = await resolveFilters({}, read.hints, tree);
      const { embedding } = await queryEmbedding(read.text, { signal });
      ids = (await byMeaning(embedding, resolved, SUGGESTED_PRODUCTS)).map((r) => String(r._id));
      semantic = true;
    } catch (err) {
      if (!(err instanceof EmbeddingError) && (err as Error)?.name !== 'MongoServerError') throw err;
    }
  }
  if (!semantic && wanted.length >= 2) {
    const resolved: ResolvedFilters = { applied: {}, categoryIds: null, brands: null };
    ids = (await byWords(q, resolved, tree, SUGGESTED_PRODUCTS)).rows.map((r) => String(r._id));
  }
  const docs = ids.length
    ? await Product.find({ _id: { $in: ids }, ...LISTED }).select('title brand categoryId price oldPrice image stock availability')
    : [];
  const byId = new Map(docs.map((d) => [String(d._id), d]));
  const products = ids.flatMap((id) => (byId.has(id) ? [suggestionOf(byId.get(id)!, tree)] : []));
  return { queries, products, semantic };
};
