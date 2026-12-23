// Semantic product search (docs/SEMANTIC_SEARCH.md), all from the environment with safe defaults.
// Read on every use, so tests and a restart-free change of the environment both work.
//
// The OpenAI API key never leaves the server: the browser only talks to /api/v1/products/semantic-search.

const intFromEnv = (name: string, fallback: number, min: number, max: number) => {
  const n = Number(process.env[name]);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

const numberFromEnv = (name: string, fallback: number, min: number, max: number) => {
  const raw = process.env[name];
  const n = raw === undefined || raw.trim() === '' ? NaN : Number(raw);
  return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
};

/** Output sizes of OpenAI's embedding models. Another model needs OPENAI_EMBEDDING_DIMENSIONS. */
const MODEL_DIMENSIONS: Record<string, number> = {
  'text-embedding-3-small': 1536,
  'text-embedding-3-large': 3072,
  'text-embedding-ada-002': 1536,
};

export const semanticSearchConfig = () => {
  const model = process.env.OPENAI_EMBEDDING_MODEL?.trim() || 'text-embedding-3-small';
  const apiKey = process.env.OPENAI_API_KEY?.trim() ?? '';
  return {
    /** SEMANTIC_SEARCH_ENABLED=false turns it off: searches use keywords only, and nothing is sent to OpenAI. */
    enabled: process.env.SEMANTIC_SEARCH_ENABLED !== 'false',
    apiKey,
    /** Turned on and with a key: products are embedded, and searches can use their meaning. */
    configured: process.env.SEMANTIC_SEARCH_ENABLED !== 'false' && apiKey.length > 0,
    model,
    /** Must equal numDimensions of the vector index (npm run search:indexes writes it from here). */
    dimensions: intFromEnv('OPENAI_EMBEDDING_DIMENSIONS', MODEL_DIMENSIONS[model] ?? 1536, 64, 4096),
    /** An OpenAI-compatible endpoint (a proxy, Azure's OpenAI-style gateway). */
    baseUrl: (process.env.OPENAI_BASE_URL?.trim() || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    /** One call to the embedding API may take this long (ms). */
    requestTimeoutMs: intFromEnv('OPENAI_EMBEDDING_TIMEOUT_MS', 10_000, 1000, 120_000),
    /** Tries of one call when OpenAI is busy (429) or fails (5xx), with growing pauses. */
    maxRetries: intFromEnv('OPENAI_EMBEDDING_MAX_RETRIES', 3, 0, 8),
    /** Texts sent in one call (OpenAI accepts up to 2048; smaller batches fail less at once). */
    batchSize: intFromEnv('OPENAI_EMBEDDING_BATCH_SIZE', 64, 1, 512),

    // ---------- Indexes (MongoDB Atlas) ----------
    /** The Atlas Vector Search index on products.embedding. */
    vectorIndex: process.env.SEMANTIC_VECTOR_INDEX?.trim() || 'product_embedding_index',
    /** The Atlas Search (full-text) index for the keyword half of hybrid search. */
    textIndex: process.env.SEMANTIC_TEXT_INDEX?.trim() || 'product_text_index',
    /** Seconds the indexes' state is reused before it is asked again. */
    indexCheckSeconds: intFromEnv('SEMANTIC_INDEX_CHECK_SECONDS', 300, 10, 86_400),

    // ---------- Ranking ----------
    /** Best matches each half (meaning, keywords) brings before they are combined. Pages go up to this. */
    maxResults: intFromEnv('SEMANTIC_MAX_RESULTS', 120, 10, 500),
    /** numCandidates = limit x this: more is more accurate and slower (Atlas recommends 10-20). */
    candidateMultiplier: intFromEnv('SEMANTIC_CANDIDATE_MULTIPLIER', 15, 1, 50),
    /**
     * The least vectorSearchScore (cosine mapped to 0-1: (1 + cos) / 2) a product needs to count as related.
     * Below it, a product found only by meaning is left out, so a search never fills up with unrelated products.
     */
    minSemanticScore: numberFromEnv('SEMANTIC_MIN_SCORE', 0.62, 0, 1),
    /** Reciprocal Rank Fusion: score = Σ weight / (k + rank). A bigger k flattens the difference between ranks. */
    rrfK: intFromEnv('SEMANTIC_RRF_K', 60, 1, 1000),
    semanticWeight: numberFromEnv('SEMANTIC_WEIGHT', 1, 0, 10),
    keywordWeight: numberFromEnv('SEMANTIC_KEYWORD_WEIGHT', 1, 0, 10),
    /** Extra for a product whose name contains the whole query, as if it were also first in another list. */
    exactNameWeight: numberFromEnv('SEMANTIC_EXACT_NAME_WEIGHT', 1, 0, 10),

    // ---------- Caching and abuse protection ----------
    /** Seconds a search's ranked results are reused (pages of one search, the same search by many visitors). */
    resultCacheSeconds: intFromEnv('SEMANTIC_RESULT_CACHE_SECONDS', 60, 0, 3600),
    /** Query embeddings kept in memory, most recently used first. They are also kept in MongoDB (semanticqueries). */
    queryCacheSize: intFromEnv('SEMANTIC_QUERY_CACHE_SIZE', 1000, 0, 100_000),
    /** Days a stored query embedding is kept after its last use. */
    queryRetentionDays: intFromEnv('SEMANTIC_QUERY_RETENTION_DAYS', 30, 1, 365),
    /**
     * New query embeddings (OpenAI calls) this server makes per minute, for everybody together. Over it, searches
     * still work with keywords only: one visitor can't run up the OpenAI bill. Cached queries don't count.
     */
    queryEmbedsPerMinute: intFromEnv('SEMANTIC_QUERY_EMBEDS_PER_MINUTE', 120, 1, 100_000),
    // ---------- Fallback to keyword search (docs/SEARCH_ANALYTICS.md) ----------
    /**
     * A search's query embedding may take this long (ms), retries included; then the search uses keywords. Shorter than
     * OPENAI_EMBEDDING_TIMEOUT_MS, which the background embedding of products keeps: a shopper is waiting here.
     */
    searchEmbeddingTimeoutMs: intFromEnv('SEARCH_EMBEDDING_TIMEOUT_MS', 3000, 200, 60_000),
    /** Tries again of a search's query embedding after 429 / 5xx (0: none, the keyword fallback is faster). */
    searchEmbeddingRetries: intFromEnv('SEARCH_EMBEDDING_MAX_RETRIES', 0, 0, 3),
    /** Atlas $vectorSearch may take this long (ms, maxTimeMS). */
    vectorTimeoutMs: intFromEnv('SEARCH_VECTOR_TIMEOUT_MS', 3000, 200, 60_000),
    /** The whole semantic half (embedding + vector search) may take this long (ms) before the keyword results are used. */
    semanticDeadlineMs: intFromEnv('SEARCH_SEMANTIC_DEADLINE_MS', 5000, 300, 120_000),
    /** The keyword search may take this long (ms, maxTimeMS). */
    keywordTimeoutMs: intFromEnv('SEARCH_KEYWORD_TIMEOUT_MS', 5000, 200, 60_000),
    /**
     * mode=semantic that worked but found nothing by meaning: keyword (default) adds the keyword results, none answers
     * with an empty list. Not a fallback: nothing failed. (hybrid always has the keyword results.)
     */
    emptySemanticFallback: process.env.SEARCH_EMPTY_SEMANTIC_FALLBACK === 'none' ? ('none' as const) : ('keyword' as const),

    // ---------- Circuit breaker for the embedding service ----------
    /** Failures in a row (timeouts, 429, 5xx, unreachable, refused key) that open the circuit. */
    breakerThreshold: intFromEnv('SEARCH_CIRCUIT_BREAKER_THRESHOLD', 5, 1, 1000),
    /** How long it stays open (ms): no calls to OpenAI, searches use keywords at once. Then a few test calls. */
    breakerResetMs: intFromEnv('SEARCH_CIRCUIT_BREAKER_RESET_MS', 30_000, 1000, 3_600_000),
    /** Test calls allowed at once while half open; one success closes the circuit, one failure opens it again. */
    breakerHalfOpenRequests: intFromEnv('SEARCH_CIRCUIT_BREAKER_HALF_OPEN_REQUESTS', 1, 1, 100),

    /** Suggestions ask for a query embedding only from this many characters, after the typing pauses. */
    suggestMinChars: intFromEnv('SEMANTIC_SUGGEST_MIN_CHARS', 4, 2, 40),

    // ---------- Background embedding of products ----------
    /** SEMANTIC_EMBEDDING_WORKER=off on all but one server if you like; any server can do it, they don't collide. */
    workerOn: process.env.SEMANTIC_EMBEDDING_WORKER !== 'off',
    /** How often the worker looks for products whose embedding is missing or out of date (ms). */
    workerPollMs: intFromEnv('SEMANTIC_EMBEDDING_POLL_MS', 30_000, 1000, 3_600_000),
    /** Products embedded per round. */
    workerBatch: intFromEnv('SEMANTIC_EMBEDDING_WORKER_BATCH', 32, 1, 512),
    /** After this many failed tries a product waits for an admin's retry (or its next edit). */
    maxAttempts: intFromEnv('SEMANTIC_EMBEDDING_MAX_ATTEMPTS', 8, 1, 50),
  };
};

export type SemanticSearchConfig = ReturnType<typeof semanticSearchConfig>;
