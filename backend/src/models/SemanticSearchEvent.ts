import mongoose from 'mongoose';

// One Smart search (GET /products/semantic-search, first page) and how it went: the mode asked for and used, whether
// it fell back to keywords and why, how many results, how long each part took (docs/SEARCH_ANALYTICS.md). Behind the
// admin's search analytics dashboard and the "Was this search helpful?" feedback (SearchFeedback names its searchId).
//
// Not the same as SearchEvent (consent-gated discovery analytics, one per searcher a day): this is a per-request
// operational log. Privacy:
//   - The query text is kept only with the visitor's analytics consent, and never when it looks like personal
//     details (services/searchTracking.ts looksPersonal). Otherwise query is null and only the figures are kept.
//   - No IP address, user agent, name or email. A signed-in searcher is a keyed hash (utils/visitor.ts), only used to
//     count different accounts and to make sure feedback on their search comes from them.
//   - Deleted after SEARCH_ANALYTICS_RETENTION_DAYS (TTL on expiresAt).
//
// Written in batches by services/searchAnalytics/recorder.ts, never while the shopper waits.

export const SEARCH_MODES = ['hybrid', 'semantic', 'keyword'] as const;
export const FALLBACK_REASONS = [
  'disabled',
  'not_configured',
  'not_atlas',
  'index_missing',
  'busy',
  'circuit_open',
  'timeout',
  'rate_limited',
  'provider_unavailable',
  'vector_search_failed',
  'embedding_failed',
] as const;
export const ERROR_STAGES = ['readiness', 'embedding', 'vector'] as const;
export const FEEDBACK_RATINGS = ['positive', 'negative'] as const;

const semanticSearchEventSchema = new mongoose.Schema(
  {
    /** Random (UUID v4), given to the shopper with the results: the only way to send feedback on this search. */
    searchId: { type: String, required: true },
    /** As searched (filters read from the words taken out), or null: see the privacy notes above. */
    query: { type: String, default: null, maxlength: 200 },
    /** utils/searchKeyword.ts normalizeKeyword of query: what makes two searches the same. */
    normalizedQuery: { type: String, default: null, maxlength: 200 },
    /** Keyed hash of the signed-in account; null for guests. */
    owner: { type: String, default: null },
    signedIn: { type: Boolean, default: false },
    requestedMode: { type: String, enum: SEARCH_MODES, required: true },
    /** What was really used: keyword when meaning was asked for but fell back. */
    searchMode: { type: String, enum: SEARCH_MODES, required: true },
    /** Meaning (the embedding and the vector search) was used. */
    semanticUsed: { type: Boolean, required: true },
    /** Meaning was asked for (hybrid or semantic) but couldn't be used: keyword results. */
    fallbackUsed: { type: Boolean, required: true },
    fallbackReason: { type: String, enum: [...FALLBACK_REASONS, null], default: null },
    /** Where meaning failed. */
    errorStage: { type: String, enum: [...ERROR_STAGES, null], default: null },
    /** mode=semantic found nothing by meaning, so keyword results were shown (not a failure). */
    emptySemanticFallback: { type: Boolean, default: false },
    resultCount: { type: Number, required: true, min: 0 },
    /** The whole request, ms. */
    responseTimeMs: { type: Number, required: true, min: 0 },
    /** null: not run (or the ranking came from the cache). */
    embeddingLatencyMs: { type: Number, default: null },
    vectorSearchLatencyMs: { type: Number, default: null },
    keywordSearchLatencyMs: { type: Number, default: null },
    /** The ranking came from the result cache. */
    cached: { type: Boolean, default: false },
    /** The query embedding came from a cache (no call to OpenAI). */
    embeddingCached: { type: Boolean, default: false },
    /** Copy of the feedback rating (SearchFeedback), so the dashboard needs no join. */
    feedback: { type: String, enum: [...FEEDBACK_RATINGS, null], default: null },
    at: { type: Date, required: true, default: Date.now },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);

semanticSearchEventSchema.index({ searchId: 1 }, { unique: true });
semanticSearchEventSchema.index({ at: 1 });
semanticSearchEventSchema.index({ normalizedQuery: 1, at: 1 });
semanticSearchEventSchema.index({ fallbackUsed: 1, at: 1 });
semanticSearchEventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('SemanticSearchEvent', semanticSearchEventSchema);
