// /api/v1/products/semantic-search: finding products by what a query means, not only by its words
// (docs/SEMANTIC_SEARCH.md). The keyword search box suggestions are SearchSuggestion in product.ts.
import type { ApiOk, IsoDate } from './common.ts';
import type { Product, SearchSuggestion } from './product.ts';

/**
 * hybrid: meaning and keywords together (the default). semantic: meaning only. keyword: words only.
 * Without semantic search available, hybrid answers with keywords and says why (`search.semantic.reason`).
 */
export type SemanticSearchMode = 'hybrid' | 'semantic' | 'keyword';

/** The filters a semantic search understands. Prices are in the shop's currency (৳). */
export interface SemanticSearchFilters {
  /** Category slugs; their sub-categories are included. */
  category?: string[];
  /** Brand names, any capitals. */
  brand?: string[];
  minPrice?: number;
  maxPrice?: number;
  /** Only products that can be ordered now. */
  inStock?: boolean;
}

/** GET /products/semantic-search: q, mode, page, limit and the filters. Lists also as "a,b". */
export interface SemanticSearchQuery extends SemanticSearchFilters {
  q: string;
  mode?: SemanticSearchMode;
  /** false: filters said in the query's words aren't applied. Default true. */
  hints?: boolean;
  page?: number;
  limit?: number;
}

export type SearchMatchSource = 'semantic' | 'keyword';

export interface SemanticSearchScore {
  /** 0-1: the combined relevance, relative to the best result of this search (the best is 1). */
  relevance: number;
  /** Atlas vectorSearchScore, 0-1 (cosine similarity as (1 + cos) / 2). null: not found by meaning. */
  semantic: number | null;
  /** The keyword search's own score (Atlas Search relevance). null: not found by keywords. */
  keyword: number | null;
  matchedBy: SearchMatchSource[];
  /** The product's name contains the whole query. */
  exactName: boolean;
}

export interface SemanticSearchResult {
  product: Product;
  score: SemanticSearchScore;
}

/** Filters read from the query's own words ("under 50,000 taka", "in stock"). A filter sent with the request wins. */
export interface SemanticQueryHints {
  minPrice?: number;
  maxPrice?: number;
  inStock?: boolean;
}

/** Why meaning wasn't used for a search: the fallback reason, also its error category in the analytics. */
export type SemanticUnavailableReason =
  | 'disabled' // SEMANTIC_SEARCH_ENABLED=false
  | 'not_configured' // no OPENAI_API_KEY
  | 'not_atlas' // the database isn't MongoDB Atlas: no vector search
  | 'index_missing' // the vector index isn't there or isn't ready yet
  | 'busy' // too many new searches this minute (the server's own budget)
  | 'circuit_open' // the embedding service failed repeatedly: not asked for a while (circuit breaker)
  | 'timeout' // the embedding or the vector search took longer than allowed
  | 'rate_limited' // the embedding service answered 429
  | 'provider_unavailable' // the embedding service was unreachable or answered 5xx
  | 'vector_search_failed' // Atlas Vector Search failed
  | 'embedding_failed'; // any other failure of the embedding service (a refused key, an unusable answer)

/** What a search really used: semantic (meaning only), hybrid (meaning and keywords) or keyword. */
export type SearchModeUsed = SemanticSearchMode;

export type KeywordEngine = 'atlas_search' | 'regex';

export interface SemanticSearchInfo {
  /** What was asked for, and what was really used. */
  requestedMode: SemanticSearchMode;
  mode: SemanticSearchMode;
  semantic: { used: boolean; reason?: SemanticUnavailableReason };
  keywordEngine: KeywordEngine;
  ranking: 'rrf';
  /** mode=semantic found nothing by meaning, so keyword results were added (SEARCH_EMPTY_SEMANTIC_FALLBACK=keyword). Not a failure. */
  emptySemanticFallback?: boolean;
  /** The ranking came from the cache (a later page, or the same search shortly before). */
  cached: boolean;
  tookMs: number;
}

/** GET /products/semantic-search. Best match first. The same shape whether meaning or the keyword fallback was used. */
export type SemanticSearchResponse = ApiOk<{
  /**
   * Names this search for feedback (POST /search/feedback). Only on the first page of a search, and null when search
   * analytics are off (SEARCH_ANALYTICS_ENABLED=false).
   */
  searchId: string | null;
  /** = search.mode. */
  searchMode: SearchModeUsed;
  /** Meaning was asked for but couldn't be used: these are keyword results. */
  fallbackUsed: boolean;
  /** Why, in the shopper's words: never a provider's error or anything internal. With fallbackUsed only. */
  fallbackReason?: string;
  /** A short line for the shopper about how the results were found. */
  message: string;
  query: string;
  results: SemanticSearchResult[];
  total: number;
  page: number;
  limit: number;
  pages: number;
  /** The filters that were applied: those sent, plus those read from the query. */
  filters: SemanticSearchFilters;
  hints: SemanticQueryHints;
  search: SemanticSearchInfo;
}>;

/** A search to suggest while typing: one of the popular searches (GET /search/popular) that fits what is typed. */
export interface SemanticSuggestion {
  text: string;
  source: 'popular';
}

/** GET /products/semantic-search/suggestions?q= */
export type SemanticSuggestionsResponse = ApiOk<{
  queries: SemanticSuggestion[];
  /** Products for the query, by meaning when it could be used, else by keywords. */
  products: SearchSuggestion[];
  semantic: boolean;
}>;

/** GET /products/semantic-search/status: whether the shop can offer Smart search. */
export type SemanticSearchStatusResponse = ApiOk<{
  available: boolean;
  reason?: SemanticUnavailableReason;
  keywordEngine: KeywordEngine;
}>;

// ---------- Admin ----------

export type SearchIndexState = 'ready' | 'building' | 'failed' | 'missing' | 'unsupported';

/** GET /admin/semantic-search: the state of product embeddings and indexes. */
export type SemanticSearchAdminResponse = ApiOk<{
  configured: boolean;
  model: string;
  dimensions: number;
  products: {
    total: number;
    /** With an embedding of the current text and model. */
    embedded: number;
    /** Waiting for their (first or new) embedding. */
    pending: number;
    /** Gave up after the most tries: waiting for a retry. */
    failed: number;
  };
  indexes: { vector: SearchIndexState; text: SearchIndexState };
  worker: { running: boolean; lastRunAt: IsoDate | null; lastError: string | null };
}>;

/** POST /admin/semantic-search/retry: failed products are queued again. */
export type SemanticRetryResponse = ApiOk<{ queued: number }>;

// ---------- Feedback (docs/SEARCH_ANALYTICS.md) ----------

export type SearchFeedbackRating = 'positive' | 'negative';
export type SearchFeedbackReason =
  | 'relevant' // positive
  | 'found_it' // positive
  | 'not_relevant'
  | 'not_found'
  | 'too_many_unrelated'
  | 'inaccurate'
  | 'other';

/** POST /search/feedback: one per search; sending again changes it. */
export interface SearchFeedbackRequest {
  searchId: string;
  rating: SearchFeedbackRating;
  reason?: SearchFeedbackReason;
  /** Up to 500 characters. Email addresses and phone numbers in it are removed. */
  comment?: string;
}

export type SearchFeedbackResponse = ApiOk<{ updated: boolean }>;

// ---------- Admin: search analytics ----------

export type SearchAnalyticsRange = '24h' | '7d' | '30d' | '90d' | 'custom';

/** The period every figure is about. */
export interface SearchAnalyticsWindow {
  range: SearchAnalyticsRange;
  from: IsoDate;
  to: IsoDate;
  /** Chart buckets: hours for 24h, days (Bangladesh time) otherwise. */
  unit: 'hour' | 'day';
}

/** GET /admin/search-analytics/overview. Rates are percentages, null when there is nothing to divide by. */
export type SearchAnalyticsOverviewResponse = ApiOk<{
  window: SearchAnalyticsWindow;
  searches: {
    /** Smart searches (first pages; later pages of one search aren't new searches). */
    total: number;
    /** Meaning was used (semantic or hybrid). */
    semantic: number;
    /** Meaning was asked for but failed or wasn't available: keyword results. */
    fallback: number;
    /** Keyword mode asked for on purpose. */
    keywordRequested: number;
    zeroResults: number;
    /** Different normalized queries (only queries stored with consent have text). */
    uniqueQueries: number;
    /** Different signed-in accounts (as keyed hashes). Guests aren't counted. */
    uniqueUsers: number;
  };
  rates: { semantic: number | null; fallback: number | null; zeroResults: number | null };
  latency: {
    /** Average over all searches, ms. */
    avgResponseMs: number | null;
    /** Average embedding + vector search time of searches that used meaning without the cache, ms. */
    avgSemanticMs: number | null;
    avgEmbeddingMs: number | null;
    avgVectorMs: number | null;
    avgKeywordMs: number | null;
  };
  feedback: {
    /** Feedback submissions (not searches). */
    total: number;
    positive: number;
    negative: number;
    /** positive / feedback submitted, %. */
    satisfaction: number | null;
    /** Searches that got feedback / searches, %: how much the satisfaction rests on. */
    responseRate: number | null;
  };
}>;

export interface SearchTrendPoint {
  /** Start of the hour or day. */
  at: IsoDate;
  searches: number;
  semantic: number;
  fallback: number;
  keywordRequested: number;
  zeroResults: number;
  fallbackRate: number | null;
  avgResponseMs: number | null;
  avgSemanticMs: number | null;
  positive: number;
  negative: number;
}

export type SearchAnalyticsTrendsResponse = ApiOk<{ window: SearchAnalyticsWindow; points: SearchTrendPoint[] }>;

export interface PopularSearchQuery {
  query: string;
  searches: number;
  avgResults: number;
  semantic: number;
  fallback: number;
  positive: number;
  negative: number;
  lastSearchedAt: IsoDate;
}

export interface AnalyticsPage {
  page: number;
  limit: number;
  total: number;
  pages: number;
}

export type PopularSearchQueriesResponse = ApiOk<
  {
    window: SearchAnalyticsWindow;
    queries: PopularSearchQuery[];
    /** Searches in the period whose text wasn't kept (no analytics consent, or it looked like personal details). */
    hiddenSearches: number;
  } & AnalyticsPage
>;

export type FailedSearchKind = 'zero_results' | 'negative_feedback' | 'fallback' | 'slow';

export interface FailedSearchQuery {
  query: string;
  searches: number;
  /** Of these searches: found nothing / fell back / slower than SEARCH_SLOW_MS. */
  zeroResults: number;
  fallback: number;
  slow: number;
  avgResponseMs: number;
  positive: number;
  negative: number;
  lastSearchedAt: IsoDate;
}

export type FailedSearchesResponse = ApiOk<
  {
    window: SearchAnalyticsWindow;
    kind: FailedSearchKind;
    slowMs: number;
    queries: FailedSearchQuery[];
    /** Searches of this kind whose text wasn't kept: counted on the overview, but they can't be listed. */
    hiddenSearches: number;
  } & AnalyticsPage
>;

export interface SearchFeedbackEntry {
  id: string;
  /** null: the search was made without analytics consent, so its text wasn't kept. */
  query: string | null;
  rating: SearchFeedbackRating;
  reason: SearchFeedbackReason | null;
  comment: string | null;
  searchMode: SearchModeUsed;
  fallbackUsed: boolean;
  resultCount: number;
  createdAt: IsoDate;
}

export type SearchFeedbackAnalyticsResponse = ApiOk<
  {
    window: SearchAnalyticsWindow;
    summary: { total: number; positive: number; negative: number; satisfaction: number | null };
    reasons: { reason: SearchFeedbackReason | 'none'; rating: SearchFeedbackRating; count: number }[];
    entries: SearchFeedbackEntry[];
  } & AnalyticsPage
>;

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export type SearchFallbackStatsResponse = ApiOk<{
  window: SearchAnalyticsWindow;
  total: number;
  fallback: number;
  fallbackRate: number | null;
  reasons: { reason: SemanticUnavailableReason; count: number; share: number }[];
  /** The embedding service's circuit breaker on the server that answered (each server keeps its own). */
  circuit: { state: CircuitState; consecutiveFailures: number; openedAt: IsoDate | null; retryAt: IsoDate | null; threshold: number; resetMs: number };
}>;
