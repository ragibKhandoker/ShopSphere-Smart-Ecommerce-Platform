import { semanticSearchConfig } from '../../config/semanticSearch.ts';
import SemanticQuery from '../../models/SemanticQuery.ts';
import { normalizeKeyword } from '../../utils/searchKeyword.ts';
import { embedText, type EmbedOptions } from './embeddings.ts';
import { EmbeddingError, type Embedding } from './types.ts';

// The embedding of a search query (docs/SEMANTIC_SEARCH.md), made once per query and model:
//
//   1. in this server's memory (the SEMANTIC_QUERY_CACHE_SIZE most recently used), else
//   2. in MongoDB (semanticqueries: shared by every server, kept across restarts), else
//   3. from OpenAI, at most SEMANTIC_QUERY_EMBEDS_PER_MINUTE new ones per minute for all visitors together; over it,
//      EmbeddingError RATE_LIMITED is thrown (status null: our own budget, not OpenAI's 429) and the search goes on
//      with keywords only.
//
// The same query asked twice at once makes one call. There is no Redis in this project: MongoDB is the shared cache.
// A Redis cache would sit between 1 and 2 (same key: model + normalized query).

const memory = new Map<string, Embedding>();
const pending = new Map<string, Promise<Embedding>>();
/** When each of this minute's new embeddings was made. */
let recentCalls: number[] = [];

const keyOf = (model: string, normalized: string) => `${model}\n${normalized}`;

const remember = (key: string, embedding: Embedding) => {
  const { queryCacheSize } = semanticSearchConfig();
  if (!queryCacheSize) return;
  memory.delete(key);
  memory.set(key, embedding);
  while (memory.size > queryCacheSize) memory.delete(memory.keys().next().value!);
};

/** Room for one more new embedding this minute? Takes it if so. */
const takeBudget = () => {
  const now = Date.now();
  recentCalls = recentCalls.filter((at) => now - at < 60_000);
  if (recentCalls.length >= semanticSearchConfig().queryEmbedsPerMinute) return false;
  recentCalls.push(now);
  return true;
};

const expiry = () => new Date(Date.now() + semanticSearchConfig().queryRetentionDays * 86_400_000);

/** From MongoDB, or made and stored there. */
const load = async (text: string, normalized: string, model: string, options: EmbedOptions): Promise<Embedding> => {
  const stored = await SemanticQuery.findOneAndUpdate(
    { normalized, model },
    { $inc: { hits: 1 }, $set: { lastUsedAt: new Date(), expiresAt: expiry() } },
  )
    .maxTimeMS(2000)
    .select('+embedding')
    .lean<{ embedding?: Embedding }>();
  if (stored?.embedding?.length) return stored.embedding;

  if (!takeBudget()) throw new EmbeddingError('RATE_LIMITED', 'Too many new searches this minute (SEMANTIC_QUERY_EMBEDS_PER_MINUTE)', { retryable: true });
  const { embedding } = await embedText(text, options);
  // Two servers making it at once: the second one's write changes nothing.
  await SemanticQuery.updateOne(
    { normalized, model },
    { $setOnInsert: { text: text.slice(0, 200), embedding, hits: 1 }, $set: { lastUsedAt: new Date(), expiresAt: expiry() } },
    { upsert: true },
  ).catch((err: Error & { code?: number }) => {
    if (err.code !== 11000) console.error('[semantic] query not cached:', err.message);
  });
  return embedding;
};

/** The query's embedding, and whether it came from a cache. Throws EmbeddingError. */
export const queryEmbedding = async (text: string, options: EmbedOptions = {}): Promise<{ embedding: Embedding; cached: boolean }> => {
  const { model } = semanticSearchConfig();
  const normalized = normalizeKeyword(text).slice(0, 200);
  const key = keyOf(model, normalized);
  const hit = memory.get(key);
  if (hit) {
    remember(key, hit);
    // Counted for suggestions, in the background.
    void SemanticQuery.updateOne({ normalized, model }, { $inc: { hits: 1 }, $set: { lastUsedAt: new Date(), expiresAt: expiry() } }).catch(() => {});
    return { embedding: hit, cached: true };
  }
  let job = pending.get(key);
  const shared = Boolean(job);
  if (!job) {
    // Shared by everyone asking the same thing at once, so not cancelled by the first asker's signal: each caller
    // still has its own deadline (hybridSearch.ts withDeadline). The timeout and retries do apply.
    job = load(text, normalized, model, { timeoutMs: options.timeoutMs, maxRetries: options.maxRetries }).finally(() => pending.delete(key));
    pending.set(key, job);
  }
  const embedding = await job;
  remember(key, embedding);
  return { embedding, cached: shared };
};

/** For tests. */
export const clearQueryEmbeddingCache = () => {
  memory.clear();
  pending.clear();
  recentCalls = [];
};
