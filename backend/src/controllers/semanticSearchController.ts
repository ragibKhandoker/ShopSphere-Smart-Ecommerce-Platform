import type {
  SemanticRetryResponse,
  SemanticSearchAdminResponse,
  SemanticSearchResponse,
  SemanticSearchStatusResponse,
  SemanticSuggestionsResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { semanticSearchConfig } from '../config/semanticSearch.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { audit } from '../services/auditLog.ts';
import { embeddingCounts, embeddingWorkerState, retryFailedEmbeddings } from '../services/semanticSearch/embeddingJobs.ts';
import { keywordEngine, semanticReadiness, semanticSearch, semanticSuggestions, SemanticUnavailableError } from '../services/semanticSearch/hybridSearch.ts';
import { searchIndexStates } from '../services/semanticSearch/searchIndexes.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { MIN_QUERY, semanticSearchRequest, semanticSuggestionsRequest } from '../validators/semanticSearchValidator.ts';

// Semantic product search (docs/SEMANTIC_SEARCH.md): public search and suggestions, and the admin's view of the
// embeddings. The work is in services/semanticSearch; these only read the checked request and answer.

const UNAVAILABLE_MESSAGES: Record<SemanticUnavailableError['reason'], string> = {
  disabled: 'Smart search is turned off. Try the regular search.',
  not_configured: 'Smart search isn’t set up on this shop yet. Try the regular search.',
  not_atlas: 'Smart search needs MongoDB Atlas Vector Search, which this database doesn’t have.',
  index_missing: 'Smart search is getting ready. Please try again in a few minutes, or use the regular search.',
  busy: 'Smart search is very busy right now. Please try again in a minute, or use the regular search.',
  embedding_failed: 'Smart search couldn’t understand that just now. Please try again, or use the regular search.',
};

/** Aborted when the visitor leaves before the answer: a pending call to OpenAI isn't waited for. */
const abortOnClose = (res: Response) => {
  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableFinished) controller.abort();
  });
  return controller.signal;
};

// GET /api/v1/products/semantic-search?q=&mode=&category=&brand=&minPrice=&maxPrice=&inStock=&hints=&page=&limit=
export const searchProductsSemantically = async (req: Request, res: Reply<SemanticSearchResponse>) => {
  const { q, mode, page, limit, category, brand, minPrice, maxPrice, inStock, hints } = validated(req, semanticSearchRequest).query;
  try {
    const answer = await semanticSearch(
      { q, mode, page, limit, useHints: hints, filters: { category, brand, minPrice, maxPrice, ...(inStock !== undefined && { inStock }) } },
      { signal: abortOnClose(res) },
    );
    // The same search by others is answered from the cache for a minute anyway; browsers may keep it a little too.
    res.set('Cache-Control', 'public, max-age=30');
    res.json({ success: true, ...answer });
  } catch (err) {
    if (err instanceof SemanticUnavailableError) return fail(res, 503, 'SEMANTIC_SEARCH_UNAVAILABLE', UNAVAILABLE_MESSAGES[err.reason], { reason: err.reason });
    throw err;
  }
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
