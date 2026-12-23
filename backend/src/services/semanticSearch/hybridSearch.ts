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
// answer says why (`search.semantic.reason`).
//
// Fallback (docs/SEARCH_ANALYTICS.md): whenever meaning was asked for (hybrid or semantic) but can't be used — not set
// up, the index missing, the embedding service failing, slow, rate limited or held back by the circuit breaker, or
// the vector search failing — the search answers with keywords instead and says why. It never fails because of
// OpenAI. The meaning half has a deadline (SEARCH_SEMANTIC_DEADLINE_MS) on top of the embedding's own timeout
// (SEARCH_EMBEDDING_TIMEOUT_MS) and the vector search's (SEARCH_VECTOR_TIMEOUT_MS). A search by meaning that worked
// but found nothing isn't a failure: with mode=semantic, SEARCH_EMPTY_SEMANTIC_FALLBACK=keyword (the default) shows
// keyword results then, marked emptySemanticFallback; =none shows none.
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
  /** For the search analytics (never sent to the shopper). */
  metrics: SearchMetrics;
}

/** Where the meaning half failed, for the analytics. */
export type SemanticErrorStage = 'readiness' | 'embedding' | 'vector';

/** How long each part took (ms; null: not run, or answered from the ranking cache). */
export interface SearchMetrics {
  embeddingMs: number | null;
  vectorMs: number | null;
  keywordMs: number | null;
  embeddingCached: boolean;
  errorStage: SemanticErrorStage | null;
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
  Product.aggregate<RankedRow>(vectorPipeline(embedding, filters, limit)).option({ maxTimeMS: semanticSearchConfig().vectorTimeoutMs });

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
  ] as PipelineStage[]).option({ maxTimeMS: semanticSearchConfig().keywordTimeoutMs });
};

const byWords = async (text: string, filters: ResolvedFilters, tree: CategoryTree, limit: number): Promise<{ rows: RankedRow[]; engine: KeywordEngine }> => {
  if ((await keywordEngine()) === 'atlas_search') {
    try {
      const rows = await Product.aggregate<RankedRow>(textSearchPipeline(text, filters, limit)).option({ maxTimeMS: semanticSearchConfig().keywordTimeoutMs });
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

/** The meaning half took longer than SEARCH_SEMANTIC_DEADLINE_MS. */
class DeadlineError extends Error {
  constructor(ms: number) {
    super(`The search by meaning took longer than ${ms} ms`);
    this.name = 'DeadlineError';
  }
}

/** The vector search failed (the stage is what tells the analytics apart). */
class VectorSearchError extends Error {
  readonly cause: unknown;
  constructor(cause: unknown) {
    super(`Vector search failed: ${(cause as Error)?.message ?? 'unknown error'}`);
    this.name = 'VectorSearchError';
    this.cause = cause;
  }
}

/** The promise, or a DeadlineError after `ms` (the signal is aborted then, so whatever listens to it stops). */
const withDeadline = <T>(work: (signal: AbortSignal) => Promise<T>, ms: number, outer?: AbortSignal): Promise<T> => {
  const controller = new AbortController();
  const onOuter = () => controller.abort();
  outer?.addEventListener('abort', onOuter, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new DeadlineError(ms));
    }, ms);
  });
  const job = work(controller.signal);
  job.catch(() => {}); // lost the race: its own error no longer matters
  return Promise.race([job, deadline]).finally(() => {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onOuter);
  });
};

const MAX_TIME_EXPIRED = 50; // MongoDB's MaxTimeMSExpired

/** Why meaning failed, as a fallback reason. Exported for the tests. */
export const fallbackReasonOf = (err: unknown): SemanticUnavailableReason => {
  if (err instanceof DeadlineError) return 'timeout';
  if (err instanceof EmbeddingError) {
    switch (err.code) {
      case 'CIRCUIT_OPEN':
        return 'circuit_open';
      case 'TIMEOUT':
      case 'CANCELLED':
        return 'timeout';
      case 'RATE_LIMITED':
        return err.status === 429 ? 'rate_limited' : 'busy';
      case 'NETWORK':
        return 'provider_unavailable';
      case 'API_ERROR':
        return (err.status ?? 0) >= 500 ? 'provider_unavailable' : 'embedding_failed';
      case 'NOT_CONFIGURED':
        return 'not_configured';
      default:
        return 'embedding_failed';
    }
  }
  const cause = err instanceof VectorSearchError ? err.cause : err;
  const { code, message = '' } = (cause ?? {}) as { code?: number; message?: string };
  if (code === MAX_TIME_EXPIRED) return 'timeout';
  if (/index/i.test(message) && /(not found|doesn't exist|does not exist|not exist|missing|no such)/i.test(message)) return 'index_missing';
  return 'vector_search_failed';
};

interface MeaningOutcome {
  rows: RankedRow[];
  used: boolean;
  reason?: SemanticUnavailableReason;
}

/** The meaning half, under its deadline. Never throws: a failure is a reason to fall back. */
const searchByMeaning = async (text: string, filters: ResolvedFilters, metrics: SearchMetrics, signal?: AbortSignal): Promise<MeaningOutcome> => {
  const config = semanticSearchConfig();
  const readiness = await semanticReadiness();
  if (!readiness.ready) {
    metrics.errorStage = 'readiness';
    return { rows: [], used: false, reason: readiness.reason };
  }
  try {
    const rows = await withDeadline(
      async (deadlineSignal) => {
        const t0 = Date.now();
        let embedding: Embedding;
        try {
          const made = await queryEmbedding(text, { signal: deadlineSignal, timeoutMs: config.searchEmbeddingTimeoutMs, maxRetries: config.searchEmbeddingRetries });
          embedding = made.embedding;
          metrics.embeddingCached = made.cached;
        } finally {
          metrics.embeddingMs = Date.now() - t0;
        }
        const t1 = Date.now();
        try {
          return await byMeaning(embedding, filters, config.maxResults);
        } catch (err) {
          throw new VectorSearchError(err);
        } finally {
          metrics.vectorMs = Date.now() - t1;
        }
      },
      config.semanticDeadlineMs,
      signal,
    );
    return { rows, used: true };
  } catch (err) {
    const reason = fallbackReasonOf(err);
    metrics.errorStage = err instanceof VectorSearchError || (err instanceof DeadlineError && metrics.vectorMs === null && metrics.embeddingMs !== null) ? 'vector' : 'embedding';
    if (err instanceof VectorSearchError) {
      console.error(`[semantic] vector search failed (${reason}), using keywords:`, (err.cause as Error)?.message);
      if (reason === 'index_missing' || reason === 'vector_search_failed') forgetIndexStates();
    } else if (err instanceof EmbeddingError) {
      // Our own budget and an open circuit are expected under load: not worth a line per search.
      if (err.code !== 'CIRCUIT_OPEN' && !(err.code === 'RATE_LIMITED' && err.status === null)) console.error(`[semantic] query embedding failed (${reason}), using keywords: ${err.code}: ${err.message}`);
    } else if (err instanceof DeadlineError) {
      console.warn(`[semantic] ${err.message}, using keywords`);
    } else {
      console.error('[semantic] search by meaning failed, using keywords:', (err as Error)?.message);
    }
    return { rows: [], used: false, reason };
  }
};

/** The words half, timed. */
const searchByWords = async (text: string, filters: ResolvedFilters, tree: CategoryTree, metrics: SearchMetrics) => {
  const t0 = Date.now();
  try {
    return await byWords(text, filters, tree, semanticSearchConfig().maxResults);
  } finally {
    metrics.keywordMs = Date.now() - t0;
  }
};

/** The whole ranking of a search: meaning and/or words, combined, with the keyword fallback. */
const rank = async (text: string, mode: SemanticSearchMode, filters: ResolvedFilters, tree: CategoryTree, metrics: SearchMetrics, signal?: AbortSignal, emptyPolicy?: 'keyword' | 'none') => {
  const config = semanticSearchConfig();
  const emptySemanticFallback = emptyPolicy ?? config.emptySemanticFallback;
  const info: CachedRanking['info'] = { requestedMode: mode, mode, semantic: { used: false }, keywordEngine: 'regex', ranking: 'rrf' };
  if (matchesNothing(filters)) {
    info.keywordEngine = await keywordEngine();
    if (mode !== 'keyword') info.semantic = { used: true };
    return { ranked: [] as Ranked[], info };
  }

  if (mode === 'keyword') {
    const found = await searchByWords(text, filters, tree, metrics);
    info.keywordEngine = found.engine;
    return { ranked: fuseRankings([], found.rows, text), info };
  }

  if (mode === 'hybrid') {
    // Both at once; the words half doesn't wait for meaning.
    const [meaning, words] = await Promise.allSettled([searchByMeaning(text, filters, metrics, signal), searchByWords(text, filters, tree, metrics)]);
    const m = meaning.status === 'fulfilled' ? meaning.value : { rows: [], used: false, reason: 'embedding_failed' as const };
    if (words.status === 'rejected') {
      // Keywords failed but meaning worked: meaning alone is better than nothing. Both failed: a real error.
      if (!m.used) throw words.reason;
      console.error('[semantic] keyword half failed, meaning only:', (words.reason as Error)?.message);
      info.keywordEngine = await keywordEngine();
    } else {
      info.keywordEngine = words.value.engine;
    }
    info.semantic = m.used ? { used: true } : { used: false, reason: m.reason };
    info.mode = m.used ? 'hybrid' : 'keyword';
    return { ranked: fuseRankings(m.rows, words.status === 'fulfilled' ? words.value.rows : [], text), info };
  }

  // mode=semantic: meaning only; keywords when meaning can't be used, or (by policy) when it found nothing.
  const m = await searchByMeaning(text, filters, metrics, signal);
  if (m.used) {
    info.semantic = { used: true };
    if (m.rows.length || emptySemanticFallback === 'none') {
      info.keywordEngine = await keywordEngine();
      return { ranked: fuseRankings(m.rows, [], text), info };
    }
    info.emptySemanticFallback = true;
  } else {
    info.semantic = { used: false, reason: m.reason };
  }
  const found = await searchByWords(text, filters, tree, metrics);
  info.keywordEngine = found.engine;
  info.mode = 'keyword';
  return { ranked: fuseRankings([], found.rows, text), info };
};

/** One page of a search, with scores. Falls back to keywords instead of failing when meaning can't be used. */
export interface SemanticSearchOptions {
  signal?: AbortSignal;
  /**
   * false: the ranking cache is neither read nor written (the evaluation suite, docs/ASSISTANT_EVALUATION.md: each run
   * measures a real search and leaves shoppers' cache alone). Query embeddings are still cached. Default true.
   */
  cache?: boolean;
  /** Overrides SEARCH_EMPTY_SEMANTIC_FALLBACK for this search (the evaluation suite scores pure semantic results). */
  emptySemanticFallback?: 'keyword' | 'none';
}

export const semanticSearch = async ({ q, mode, page, limit, filters, useHints = true }: SemanticSearchRequest, { signal, cache = true, emptySemanticFallback }: SemanticSearchOptions = {}): Promise<SemanticSearchAnswer> => {
  const started = Date.now();
  const read = readQueryHints(q);
  const tree = await loadCategoryTree();
  const resolved = await resolveFilters(filters, useHints ? read.hints : {}, tree);
  const metrics: SearchMetrics = { embeddingMs: null, vectorMs: null, keywordMs: null, embeddingCached: false, errorStage: null };

  const key = JSON.stringify([mode, normalizeKeyword(read.text), resolved.applied, emptySemanticFallback ?? null]);
  let hit = cache ? cachedRanking(key) : null;
  const cached = Boolean(hit);
  if (!hit) {
    const { ranked, info } = await rank(read.text, mode, resolved, tree, metrics, signal, emptySemanticFallback);
    hit = { at: Date.now(), ranked, info };
    // A degraded answer (meaning failed for a moment) isn't kept: the next search tries meaning again.
    if (cache && (info.semantic.used || mode === 'keyword' || info.semantic.reason === 'disabled' || info.semantic.reason === 'not_configured')) keepRanking(key, hit);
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
    // A copy: a meaning half that lost the race to its deadline may still be finishing.
    metrics: { ...metrics },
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
      const { embedding } = await queryEmbedding(read.text, { signal, timeoutMs: config.searchEmbeddingTimeoutMs, maxRetries: config.searchEmbeddingRetries });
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
