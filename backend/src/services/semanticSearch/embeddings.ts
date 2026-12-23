import * as z from 'zod';
import { semanticSearchConfig, type SemanticSearchConfig } from '../../config/semanticSearch.ts';
import { embeddingBreaker, type Outcome } from './circuitBreaker.ts';
import { EmbeddingError, type Embedding, type EmbeddingResponse } from './types.ts';

// The embedding service (docs/SEMANTIC_SEARCH.md): turns texts into vectors with OpenAI's embeddings API
// (OPENAI_EMBEDDING_MODEL, text-embedding-3-small by default). Used for products (embeddingJobs.ts) and for search
// queries (queryEmbeddings.ts). Plain fetch: no SDK to keep up to date, and the key is only ever in this request's
// Authorization header, never logged and never in an error message.
//
//   - Batches: up to OPENAI_EMBEDDING_BATCH_SIZE texts per call; the same text twice in one list is sent once.
//   - 429 and 5xx are tried again (OPENAI_EMBEDDING_MAX_RETRIES) after the pause OpenAI asks for (Retry-After),
//     else 1 s, 2 s, 4 s... with jitter. 400 / 401 / 403 are not: they won't get better by themselves.
//   - Every call has a timeout (OPENAI_EMBEDDING_TIMEOUT_MS; searches pass a shorter one, SEARCH_EMBEDDING_TIMEOUT_MS).
//   - A circuit breaker (circuitBreaker.ts) watches every call: after repeated failures calls fail at once with
//     CIRCUIT_OPEN for a while, so searches fall back to keywords without waiting.
//   - The answer is checked: one vector per text, in order, of the configured size, finite numbers only.

/** OpenAI's limit is 8191 tokens per text; 1 token is at least ~1 character, usually ~4. This stays far below it. */
export const MAX_TEXT_CHARS = 8000;

const embeddingAnswer = z.object({
  data: z
    .array(
      z.object({
        index: z.number().int().min(0),
        embedding: z.array(z.number().refine(Number.isFinite, 'not a finite number')),
      }),
    )
    .min(1),
  model: z.string().optional(),
  usage: z.object({ prompt_tokens: z.number().int().min(0) }).partial().optional(),
});

const errorAnswer = z.object({ error: z.object({ message: z.string().optional(), code: z.string().nullish(), type: z.string().optional() }) });

/** Retry-After: seconds, or an HTTP date. Never more than a minute: a search can't wait longer. */
const retryAfterMs = (header: string | null): number | null => {
  if (!header) return null;
  const seconds = Number(header);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, 60_000) : null;
};

/** 1 s, 2 s, 4 s... up to 20 s, with up to 25% jitter so many servers don't retry at the same moment. */
const backoffMs = (attempt: number) => Math.min(20_000, 1000 * 2 ** attempt) * (1 + Math.random() * 0.25);

/** What an error answer says, without the request: OpenAI's own message is safe to log (it never repeats the key). */
const describe = async (res: Response) => {
  const body = await res.json().catch(() => null);
  const parsed = errorAnswer.safeParse(body);
  return parsed.success ? (parsed.data.error.message ?? parsed.data.error.code ?? `HTTP ${res.status}`) : `HTTP ${res.status}`;
};

export interface EmbedOptions {
  /** The caller's own cancel (a search's deadline). */
  signal?: AbortSignal;
  /** Per attempt; OPENAI_EMBEDDING_TIMEOUT_MS when left out. */
  timeoutMs?: number;
  /** Tries after the first; OPENAI_EMBEDDING_MAX_RETRIES when left out. */
  maxRetries?: number;
}

/** Sleeps, unless the caller gives up first. */
const pause = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new EmbeddingError('CANCELLED', 'The search was cancelled'));
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new EmbeddingError('CANCELLED', 'The search was cancelled'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });

/** What a failed call says about the service's health, for the breaker. */
export const breakerOutcome = (err: unknown): Outcome => {
  if (!(err instanceof EmbeddingError)) return 'failure';
  return err.code === 'INVALID_INPUT' || err.code === 'CANCELLED' || err.code === 'NOT_CONFIGURED' || err.code === 'CIRCUIT_OPEN' ? 'neutral' : 'failure';
};

/** One call for one batch of distinct texts, with retries. */
const callOnce = async (texts: string[], config: SemanticSearchConfig, { signal, timeoutMs = config.requestTimeoutMs, maxRetries = config.maxRetries }: EmbedOptions): Promise<{ embeddings: Embedding[]; model: string; tokens: number }> => {
  for (let attempt = 0; ; attempt++) {
    const timeout = AbortSignal.timeout(timeoutMs);
    let res: Response;
    try {
      res = await fetch(`${config.baseUrl}/embeddings`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: config.model, input: texts, encoding_format: 'float', ...(config.model.startsWith('text-embedding-3') && { dimensions: config.dimensions }) }),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch (err) {
      // The caller gave up (the visitor left): not worth a retry.
      if (signal?.aborted) throw new EmbeddingError('CANCELLED', 'The search was cancelled');
      const timedOut = timeout.aborted || (err as Error)?.name === 'TimeoutError';
      if (attempt < maxRetries) {
        await pause(backoffMs(attempt), signal);
        continue;
      }
      throw timedOut
        ? new EmbeddingError('TIMEOUT', `The embedding service didn't answer within ${timeoutMs} ms`, { retryable: true })
        : new EmbeddingError('NETWORK', `The embedding service couldn't be reached: ${(err as Error)?.message ?? 'unknown error'}`, { retryable: true });
    }

    if (res.ok) {
      const parsed = embeddingAnswer.safeParse(await res.json().catch(() => null));
      if (!parsed.success && signal?.aborted) throw new EmbeddingError('CANCELLED', 'The search was cancelled');
      if (!parsed.success) throw new EmbeddingError('BAD_RESPONSE', `The embedding service sent an answer that can't be used: ${parsed.error.issues[0]?.message ?? 'unknown'}`, { status: res.status, retryable: true });
      const { data, model, usage } = parsed.data;
      if (data.length !== texts.length) throw new EmbeddingError('BAD_RESPONSE', `Asked for ${texts.length} embeddings, got ${data.length}`, { status: res.status, retryable: true });
      const ordered: Embedding[] = new Array(texts.length);
      for (const item of data) {
        if (item.index >= texts.length || ordered[item.index]) throw new EmbeddingError('BAD_RESPONSE', 'The embeddings came back with wrong or repeated positions', { status: res.status, retryable: true });
        if (item.embedding.length !== config.dimensions) {
          // A different model or OPENAI_EMBEDDING_DIMENSIONS than the vector index: storing it would break searches.
          throw new EmbeddingError('BAD_RESPONSE', `Expected ${config.dimensions} numbers per embedding, got ${item.embedding.length}: check OPENAI_EMBEDDING_DIMENSIONS`, { status: res.status });
        }
        ordered[item.index] = item.embedding;
      }
      return { embeddings: ordered, model: model ?? config.model, tokens: usage?.prompt_tokens ?? 0 };
    }

    const wait = retryAfterMs(res.headers.get('retry-after'));
    const message = await describe(res);
    const busy = res.status === 429 || res.status >= 500;
    if (busy && attempt < maxRetries) {
      await pause(wait ?? backoffMs(attempt), signal);
      continue;
    }
    if (res.status === 401 || res.status === 403) throw new EmbeddingError('AUTH_FAILED', `The embedding service refused the API key: ${message}`, { status: res.status });
    if (res.status === 429) throw new EmbeddingError('RATE_LIMITED', `The embedding service is rate limiting: ${message}`, { status: 429, retryable: true, retryAfterMs: wait });
    if (res.status === 400) throw new EmbeddingError('INVALID_INPUT', `The embedding service refused the input: ${message}`, { status: 400 });
    throw new EmbeddingError('API_ERROR', `The embedding service failed: ${message}`, { status: res.status, retryable: res.status >= 500 });
  }
};

/** A text ready to embed: one line of spaces, no control characters, and short enough. */
export const prepareText = (text: string) =>
  text
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim()
    .slice(0, MAX_TEXT_CHARS);

/**
 * Embeddings for these texts, in their order. Texts that are the same after preparing are embedded once.
 * Throws EmbeddingError; never a raw fetch or parsing error.
 */
export const embedTexts = async (texts: readonly string[], options: EmbedOptions = {}): Promise<EmbeddingResponse> => {
  const config = semanticSearchConfig();
  if (!config.configured) throw new EmbeddingError('NOT_CONFIGURED', config.enabled ? 'OPENAI_API_KEY is not set' : 'Semantic search is turned off (SEMANTIC_SEARCH_ENABLED=false)');
  const prepared = texts.map(prepareText);
  if (!prepared.length || prepared.some((t) => !t)) throw new EmbeddingError('INVALID_INPUT', 'Every text to embed must have some content');

  const distinct = [...new Set(prepared)];
  const vectors = new Map<string, Embedding>();
  let promptTokens = 0;
  for (let i = 0; i < distinct.length; i += config.batchSize) {
    const batch = distinct.slice(i, i + config.batchSize);
    if (!embeddingBreaker.allow()) {
      const { retryAt } = embeddingBreaker.snapshot();
      throw new EmbeddingError('CIRCUIT_OPEN', 'The embedding service is failing: calls are paused for a moment', { retryable: true, retryAfterMs: retryAt ? Math.max(0, retryAt.getTime() - Date.now()) : null });
    }
    let answer: Awaited<ReturnType<typeof callOnce>>;
    try {
      answer = await callOnce(batch, config, options);
    } catch (err) {
      embeddingBreaker.record(breakerOutcome(err));
      throw err;
    }
    embeddingBreaker.record('success');
    batch.forEach((text, j) => vectors.set(text, answer.embeddings[j]));
    promptTokens += answer.tokens;
  }
  // The configured name, not the one in the answer: stored embeddings are compared by it.
  return { model: config.model, embeddings: prepared.map((t) => vectors.get(t)!), promptTokens };
};

/** One text's embedding. */
export const embedText = async (text: string, options: EmbedOptions = {}) => {
  const { embeddings, model } = await embedTexts([text], options);
  return { embedding: embeddings[0], model };
};
