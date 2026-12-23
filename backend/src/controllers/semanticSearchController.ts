import type {
  SemanticRetryResponse,
  SemanticSearchAdminResponse,
  SemanticSearchResponse,
  SemanticSearchStatusResponse,
  SemanticSuggestionsResponse,
  SemanticUnavailableReason,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { semanticSearchConfig } from '../config/semanticSearch.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { audit } from '../services/auditLog.ts';
import { recordSearchEvent } from '../services/searchAnalytics/recorder.ts';
import { looksPersonal } from '../services/searchTracking.ts';
import { embeddingCounts, embeddingWorkerState, retryFailedEmbeddings } from '../services/semanticSearch/embeddingJobs.ts';
import { keywordEngine, semanticReadiness, semanticSearch, semanticSuggestions, type SemanticSearchAnswer } from '../services/semanticSearch/hybridSearch.ts';
import { readQueryHints } from '../services/semanticSearch/queryHints.ts';
import { searchIndexStates } from '../services/semanticSearch/searchIndexes.ts';
import type { Reply } from '../utils/apiResponse.ts';
import { normalizeKeyword } from '../utils/searchKeyword.ts';
import { accountVisitor, analyticsAllowed, signedInId } from '../utils/visitor.ts';
import { MIN_QUERY, semanticSearchRequest, semanticSuggestionsRequest } from '../validators/semanticSearchValidator.ts';

// Semantic product search (docs/SEMANTIC_SEARCH.md): public search and suggestions, and the admin's view of the
// embeddings. The work is in services/semanticSearch; these only read the checked request and answer.
//
// A search never fails because of OpenAI or the vector index: it falls back to keywords and says so in plain words
// (docs/SEARCH_ANALYTICS.md). Provider errors, keys and stack traces never reach the shopper.

/** Why there are keyword results only, in the shopper's words. Nothing internal. */
export const FALLBACK_MESSAGES: Record<SemanticUnavailableReason, string> = {
  disabled: 'Smart search is turned off, so these are regular keyword results.',
  not_configured: 'Smart search isn’t set up on this shop yet, so these are regular keyword results.',
  not_atlas: 'Smart search isn’t available on this shop, so these are regular keyword results.',
  index_missing: 'Smart search is getting ready, so these are regular keyword results for now.',
  busy: 'Smart search is very busy right now, so these are regular keyword results.',
  circuit_open: 'Smart search is temporarily unavailable, so these are regular keyword results.',
  timeout: 'Smart search took too long, so these are regular keyword results.',
  rate_limited: 'Smart search is very busy right now, so these are regular keyword results.',
  provider_unavailable: 'Smart search is temporarily unavailable, so these are regular keyword results.',
  vector_search_failed: 'Smart search had a problem, so these are regular keyword results.',
  embedding_failed: 'Smart search couldn’t understand that just now, so these are regular keyword results.',
};

/** The line shown above the results. */
export const searchMessage = ({ search, total }: Pick<SemanticSearchAnswer, 'search' | 'total'>, fallbackUsed: boolean) => {
  if (fallbackUsed) return FALLBACK_MESSAGES[search.semantic.reason ?? 'embedding_failed'];
  if (search.emptySemanticFallback) return total ? 'Nothing matched the meaning closely, so these results match your words.' : 'Nothing matched your search.';
  if (search.mode === 'keyword') return total ? 'Results that match your words.' : 'Nothing matched your search.';
  return total ? 'Results ranked by what your search means, and by its words.' : 'Nothing matched your search.';
};

/** Aborted when the visitor leaves before the answer: a pending call to OpenAI isn't waited for. */
const abortOnClose = (res: Response) => {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) controller.abort();
  });
  return controller.signal;
};

/** The search event for the analytics (first pages only): text only with consent and when it isn't personal. */
const recordEvent = (req: Request, answer: SemanticSearchAnswer, fallbackUsed: boolean, responseTimeMs: number) => {
  const text = readQueryHints(answer.query).text.slice(0, 200);
  const keepText = analyticsAllowed(req) && !looksPersonal(answer.query) && text.length >= MIN_QUERY;
  const userId = signedInId(req);
  const { search, metrics } = answer;
  return recordSearchEvent({
    query: keepText ? text : null,
    normalizedQuery: keepText ? normalizeKeyword(text).slice(0, 200) : null,
    owner: userId ? accountVisitor('search', userId).visitor : null,
    signedIn: Boolean(userId),
    requestedMode: search.requestedMode,
    searchMode: search.mode,
    semanticUsed: search.semantic.used,
    fallbackUsed,
    fallbackReason: fallbackUsed ? (search.semantic.reason ?? 'embedding_failed') : null,
    errorStage: fallbackUsed ? metrics.errorStage : null,
    emptySemanticFallback: Boolean(search.emptySemanticFallback),
    resultCount: answer.total,
    responseTimeMs,
    embeddingLatencyMs: metrics.embeddingMs,
    vectorSearchLatencyMs: metrics.vectorMs,
    keywordSearchLatencyMs: metrics.keywordMs,
    cached: search.cached,
    embeddingCached: metrics.embeddingCached,
  });
};

// GET /api/v1/products/semantic-search?q=&mode=&category=&brand=&minPrice=&maxPrice=&inStock=&hints=&page=&limit=
export const searchProductsSemantically = async (req: Request, res: Reply<SemanticSearchResponse>) => {
  const started = Date.now();
  const { q, mode, page, limit, category, brand, minPrice, maxPrice, inStock, hints } = validated(req, semanticSearchRequest).query;
  const answer = await semanticSearch(
    { q, mode, page, limit, useHints: hints, filters: { category, brand, minPrice, maxPrice, ...(inStock !== undefined && { inStock }) } },
    { signal: abortOnClose(res) },
  );
  const { metrics: _metrics, ...shown } = answer;
  // Meaning was asked for (hybrid or semantic) but couldn't be used.
  const fallbackUsed = mode !== 'keyword' && !answer.search.semantic.used;
  // Later pages of one search are the same search: one event, one feedback.
  const searchId = page === 1 ? recordEvent(req, answer, fallbackUsed, Date.now() - started) : null;
  // Each answer has its own searchId: never kept by a browser or a shared cache. (The ranking is cached on the server.)
  res.set('Cache-Control', 'private, no-store');
  res.json({
    success: true,
    searchId,
    searchMode: answer.search.mode,
    fallbackUsed,
    ...(fallbackUsed && { fallbackReason: FALLBACK_MESSAGES[answer.search.semantic.reason ?? 'embedding_failed'] }),
    message: searchMessage(answer, fallbackUsed),
    ...shown,
  });
};

// GET /api/v1/products/semantic-search/suggestions?q=
export const getSemanticSuggestions = async (req: Request, res: Reply<SemanticSuggestionsResponse>) => {
  const { q } = validated(req, semanticSuggestionsRequest).query;
  if (q.length < MIN_QUERY) return res.json({ success: true, queries: [], products: [], semantic: false });
  const answer = await semanticSuggestions(q, { signal: abortOnClose(res) });
  res.set('Cache-Control', 'public, max-age=60');
  res.json({ success: true, ...answer });
};

// GET /api/v1/products/semantic-search/status   Whether the shop can offer Smart search (the header's switch).
export const getSemanticSearchStatus = async (_req: Request, res: Reply<SemanticSearchStatusResponse>) => {
  const [readiness, engine] = await Promise.all([semanticReadiness(), keywordEngine()]);
  res.set('Cache-Control', 'public, max-age=60');
  res.json({ success: true, available: readiness.ready, ...(!readiness.ready && { reason: readiness.reason }), keywordEngine: engine });
};

// GET /api/v1/admin/semantic-search   (admin)
export const getSemanticSearchAdmin = async (_req: Request, res: Reply<SemanticSearchAdminResponse>) => {
  const config = semanticSearchConfig();
  const [products, indexes] = await Promise.all([embeddingCounts(), searchIndexStates({ fresh: true })]);
  const worker = embeddingWorkerState();
  res.json({
    success: true,
    configured: config.configured,
    model: config.model,
    dimensions: config.dimensions,
    products,
    indexes: { vector: indexes.vector, text: indexes.text },
    worker: { running: worker.running, lastRunAt: worker.lastRunAt, lastError: worker.lastError ?? indexes.problem },
  });
};

// POST /api/v1/admin/semantic-search/retry   (admin)   Products that gave up are embedded again.
export const retrySemanticEmbeddings = async (req: Request, res: Reply<SemanticRetryResponse>) => {
  const queued = await retryFailedEmbeddings();
  audit(req, { action: 'semantic_search.retry', category: 'business', description: `Product embeddings queued again: ${queued}`, resourceType: 'product', metadata: { queued } });
  res.json({ success: true, queued });
};
