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

/** Why meaning wasn't used for a search. */
export type SemanticUnavailableReason =
  | 'disabled' // SEMANTIC_SEARCH_ENABLED=false
  | 'not_configured' // no OPENAI_API_KEY
  | 'not_atlas' // the database isn't MongoDB Atlas: no vector search
  | 'index_missing' // the vector index isn't there or isn't ready yet
  | 'busy' // too many new searches this minute
  | 'embedding_failed'; // the embedding service didn't answer

export type KeywordEngine = 'atlas_search' | 'regex';

export interface SemanticSearchInfo {
  /** What was asked for, and what was really used. */
  requestedMode: SemanticSearchMode;
  mode: SemanticSearchMode;
  semantic: { used: boolean; reason?: SemanticUnavailableReason };
  keywordEngine: KeywordEngine;
  ranking: 'rrf';
  /** The ranking came from the cache (a later page, or the same search shortly before). */
  cached: boolean;
  tookMs: number;
}

/** GET /products/semantic-search. Best match first. */
export type SemanticSearchResponse = ApiOk<{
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
