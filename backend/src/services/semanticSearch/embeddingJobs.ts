import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { semanticSearchConfig } from '../../config/semanticSearch.ts';
import Product, { embeddingRevision } from '../../models/Product.js';
import { loadCategoryTree } from '../categoryTree.ts';
import { embedTexts } from './embeddings.ts';
import { EMBEDDABLE_PROJECTION, embeddingHash, productText, type EmbeddableProduct } from './productText.ts';
import { embeddingBreaker } from './circuitBreaker.ts';
import { EmbeddingError, type Embedding } from './types.ts';

// Keeps every product's embedding in step with its text, in the background (docs/SEMANTIC_SEARCH.md).
//
//   - A new product, or an edit of its name, description, category, brand, tags or highlights, marks it stale
//     (the pre('save') hook in models/Product.js; markEmbeddingsStale for updateMany). Stock, price and view changes
//     don't. A deleted product takes its embedding with it: there is nothing to clean up.
//   - The worker takes due stale products in batches (SEMANTIC_EMBEDDING_WORKER_BATCH), locked for a few minutes so
//     two servers never take the same one, builds their text, and skips those whose text didn't really change (same
//     hash): only new texts are sent to OpenAI, in one call per batch.
//   - The embedding is stored only if the product wasn't edited meanwhile (its `rev`); otherwise it is stored but
//     stays stale, and the next round embeds the newer text.
//   - A failure is tried again later, 30 s, 1 min, 2 min... up to 6 hours apart. After SEMANTIC_EMBEDDING_MAX_ATTEMPTS
//     tries the product waits for retryFailedEmbeddings (Admin, or npm run embeddings:sync -- --retry-failed) or its
//     next edit. Until it has an embedding, a product is still found by keywords.
//
// Runs in the API server (startEmbeddingWorker in server.js); the setup script runs it to the end once (syncAll).

const LOCK_MS = 5 * 60_000;
const MIN_RETRY_MS = 30_000;
const MAX_RETRY_MS = 6 * 60 * 60_000;
/** Soon after an edit, so a new product is searchable by meaning within seconds. Several edits make one round. */
const KICK_DELAY_MS = 2000;

/** The stored fields the worker reads and writes. The model leaves them out of every other read (select: false). */
interface StoredProduct extends EmbeddableProduct {
  _id: mongoose.Types.ObjectId;
  embedding?: Embedding;
  embeddingSync?: {
    stale?: boolean;
    rev?: string;
    hash?: string;
    model?: string;
    embeddedAt?: Date;
    attempts?: number;
    retryAt?: Date;
    lastError?: string;
    gaveUp?: boolean;
    lockedUntil?: Date;
    lockToken?: string;
  };
}

/** The products collection itself: the worker's fields aren't in the model's types, and it needs no hooks. */
const collection = () => {
  const db = mongoose.connection.db;
  if (!db) throw new Error('The database is not connected');
  return db.collection<StoredProduct>(Product.collection.collectionName);
};

/** Marks these products' embeddings out of date, e.g. after an updateMany that changed a name or category. */
export const markEmbeddingsStale = async (filter: Record<string, unknown>) => {
  const { modifiedCount } = await Product.updateMany(filter, {
    $set: {
      'embeddingSync.stale': true,
      'embeddingSync.rev': embeddingRevision(),
      'embeddingSync.attempts': 0,
      'embeddingSync.gaveUp': false,
      'embeddingSync.retryAt': new Date(),
    },
  }, { timestamps: false });
  if (modifiedCount) kickEmbeddingWorker();
  return modifiedCount;
};

/**
 * Products from before semantic search have no embeddingSync at all: they become due, once. Also products embedded
 * with another model (OPENAI_EMBEDDING_MODEL changed): their vectors can't be compared with the new ones.
 */
export const queueMissingEmbeddings = async () => {
  const { model } = semanticSearchConfig();
  const { modifiedCount } = await collection().updateMany(
    { $or: [{ 'embeddingSync.rev': { $exists: false } }, { 'embeddingSync.stale': false, 'embeddingSync.model': { $ne: model } }] },
    { $set: { 'embeddingSync.stale': true, 'embeddingSync.rev': embeddingRevision(), 'embeddingSync.attempts': 0, 'embeddingSync.gaveUp': false, 'embeddingSync.retryAt': new Date() } },
  );
  return modifiedCount;
};

/** Failed products are tried again now. How many. */
export const retryFailedEmbeddings = async () => {
  const { modifiedCount } = await collection().updateMany(
    { 'embeddingSync.stale': true, 'embeddingSync.gaveUp': true },
    { $set: { 'embeddingSync.gaveUp': false, 'embeddingSync.attempts': 0, 'embeddingSync.retryAt': new Date() }, $unset: { 'embeddingSync.lockedUntil': '', 'embeddingSync.lockToken': '' } },
  );
  if (modifiedCount) kickEmbeddingWorker();
  return modifiedCount;
};

/** Counts for Admin > Semantic search. */
export const embeddingCounts = async () => {
  const { model } = semanticSearchConfig();
  const products = collection();
  const [total, embedded, pending, failed] = await Promise.all([
    products.estimatedDocumentCount(),
    products.countDocuments({ 'embeddingSync.stale': false, 'embeddingSync.model': model }),
    products.countDocuments({ 'embeddingSync.stale': { $ne: false }, 'embeddingSync.gaveUp': { $ne: true } }),
    products.countDocuments({ 'embeddingSync.stale': true, 'embeddingSync.gaveUp': true }),
  ]);
  return { total, embedded, pending, failed };
};

const retryDelay = (attempts: number, wantedMs: number | null) =>
  Math.max(wantedMs ?? 0, Math.min(MAX_RETRY_MS, MIN_RETRY_MS * 2 ** Math.max(0, attempts - 1)));

/** Takes up to `limit` due products for this worker. */
const claim = async (limit: number) => {
  const now = new Date();
  const token = crypto.randomBytes(12).toString('hex');
  const due = {
    'embeddingSync.stale': true,
    'embeddingSync.gaveUp': { $ne: true },
    'embeddingSync.retryAt': { $lte: now },
    $or: [{ 'embeddingSync.lockedUntil': { $exists: false } }, { 'embeddingSync.lockedUntil': null }, { 'embeddingSync.lockedUntil': { $lt: now } }],
  };
  const products = collection();
  const ids = (await products.find(due, { projection: { _id: 1 } }).sort({ 'embeddingSync.retryAt': 1 }).limit(limit).toArray()).map((p) => p._id);
  if (!ids.length) return { token, rows: [] as StoredProduct[] };
  // Another server may take some of them first: only those still due become ours.
  await products.updateMany({ _id: { $in: ids }, ...due }, { $set: { 'embeddingSync.lockedUntil': new Date(now.getTime() + LOCK_MS), 'embeddingSync.lockToken': token } });
  const rows = await products
    .find({ _id: { $in: ids }, 'embeddingSync.lockToken': token }, { projection: { ...EMBEDDABLE_PROJECTION, 'embeddingSync.rev': 1, 'embeddingSync.hash': 1, 'embeddingSync.model': 1, 'embeddingSync.attempts': 1 } })
    .toArray();
  return { token, rows };
};

const UNLOCK = { 'embeddingSync.lockedUntil': '', 'embeddingSync.lockToken': '' } as const;

/** Stores a fresh embedding (or confirms the old one). Fresh only if the product wasn't edited since it was read. */
const store = async (row: StoredProduct, token: string, hash: string, model: string, embedding?: Embedding) => {
  const products = collection();
  const now = new Date();
  const vector = embedding ? { embedding } : {};
  const done = await products.updateOne(
    { _id: row._id, 'embeddingSync.lockToken': token, 'embeddingSync.rev': row.embeddingSync?.rev },
    {
      $set: { ...vector, 'embeddingSync.stale': false, 'embeddingSync.hash': hash, 'embeddingSync.model': model, 'embeddingSync.embeddedAt': now, 'embeddingSync.attempts': 0, 'embeddingSync.gaveUp': false },
      $unset: { ...UNLOCK, 'embeddingSync.lastError': '' },
    },
  );
  if (done.matchedCount) return true;
  // Edited meanwhile: keep what was made, and let the next round embed the newer text.
  if (embedding) {
    await products.updateOne({ _id: row._id, 'embeddingSync.lockToken': token }, { $set: { embedding, 'embeddingSync.hash': hash, 'embeddingSync.model': model, 'embeddingSync.embeddedAt': now }, $unset: UNLOCK });
  } else {
    await products.updateOne({ _id: row._id, 'embeddingSync.lockToken': token }, { $unset: UNLOCK });
  }
  return false;
};

/** A failed try: when to try again, or give up after the most tries. */
const failed = async (rows: StoredProduct[], token: string, err: EmbeddingError | Error) => {
  const { maxAttempts } = semanticSearchConfig();
  const code = err instanceof EmbeddingError ? `${err.code}${err.status ? ` (${err.status})` : ''}` : 'ERROR';
  const wanted = err instanceof EmbeddingError ? err.retryAfterMs : null;
  // Wrong input never gets better by trying again.
  const permanent = err instanceof EmbeddingError && err.code === 'INVALID_INPUT';
  await collection().bulkWrite(
    rows.map((row) => {
      const attempts = (row.embeddingSync?.attempts ?? 0) + 1;
      const gaveUp = permanent || attempts >= maxAttempts;
      return {
        updateOne: {
          filter: { _id: row._id, 'embeddingSync.lockToken': token },
          update: {
            $set: {
              'embeddingSync.attempts': attempts,
              'embeddingSync.gaveUp': gaveUp,
              'embeddingSync.retryAt': new Date(Date.now() + retryDelay(attempts, wanted)),
              // The code and a short reason only: OpenAI's messages never hold the key, but keep it short anyway.
              'embeddingSync.lastError': `${code}: ${err.message}`.slice(0, 300),
            },
            $unset: UNLOCK,
          },
        },
      };
    }),
    { ordered: false },
  );
};

export interface EmbeddingRound {
  /** Products taken this round. */
  claimed: number;
  /** Sent to OpenAI and stored. */
  embedded: number;
  /** Text unchanged since the last embedding: marked fresh without a call. */
  unchanged: number;
  failed: number;
}

/** One round: up to SEMANTIC_EMBEDDING_WORKER_BATCH due products. Throws only when the database fails. */
export const processEmbeddingBatch = async (limit = semanticSearchConfig().workerBatch): Promise<EmbeddingRound> => {
  const config = semanticSearchConfig();
  const round: EmbeddingRound = { claimed: 0, embedded: 0, unchanged: 0, failed: 0 };
  if (!config.configured) return round;
  // The provider is failing (circuitBreaker.ts): leave products alone until the breaker lets a test call through.
  if (embeddingBreaker.current() === 'OPEN') return round;
  const { token, rows } = await claim(limit);
  round.claimed = rows.length;
  if (!rows.length) return round;

  const tree = await loadCategoryTree();
  const work: { row: StoredProduct; text: string; hash: string }[] = [];
  for (const row of rows) {
    const text = productText(row, tree);
    const hash = embeddingHash(text, config.model);
    if (!text) {
      await failed([row], token, new EmbeddingError('INVALID_INPUT', 'The product has no text to embed'));
      round.failed++;
    } else if (row.embeddingSync?.hash === hash && row.embeddingSync?.model === config.model) {
      // Saved again without a real change: the stored embedding is still right.
      await store(row, token, hash, config.model);
      round.unchanged++;
    } else {
      work.push({ row, text, hash });
    }
  }
  if (!work.length) return round;

  try {
    const { embeddings, promptTokens } = await embedTexts(work.map((w) => w.text));
    await Promise.all(work.map((w, i) => store(w.row, token, w.hash, config.model, embeddings[i])));
    round.embedded = work.length;
    if (promptTokens) console.log(`[semantic] embedded ${work.length} product(s), ${promptTokens} tokens`);
  } catch (err) {
    if (!(err instanceof EmbeddingError)) throw err;
    if (err.code === 'CIRCUIT_OPEN' || err.code === 'CANCELLED') {
      // Not this product's fault: put them back without counting a try.
      await collection().updateMany({ _id: { $in: work.map((w) => w.row._id) }, 'embeddingSync.lockToken': token }, { $unset: UNLOCK });
      round.failed += work.length;
      pausedUntil = Date.now() + Math.max(err.retryAfterMs ?? 0, 10_000);
      return round;
    }
    await failed(work.map((w) => w.row), token, err);
    round.failed += work.length;
    lastError = `${err.code}: ${err.message}`.slice(0, 300);
    console.error(`[semantic] embedding ${work.length} product(s) failed: ${err.code}: ${err.message}`);
    // The key is wrong or the quota is used up: every product would fail the same way. Wait before the next round.
    if (err.code === 'AUTH_FAILED' || err.code === 'RATE_LIMITED') pausedUntil = Date.now() + Math.max(err.retryAfterMs ?? 0, 5 * 60_000);
  }
  return round;
};

// ---------- The worker ----------

let running = false;
let current: Promise<unknown> = Promise.resolve();
let kickTimer: ReturnType<typeof setTimeout> | null = null;
let pausedUntil = 0;
let lastRunAt: Date | null = null;
let lastError: string | null = null;
let rerun = false;
let busy = false;

/** Rounds until nothing is due (or a round fails), one at a time. */
const drain = async () => {
  if (busy) {
    rerun = true;
    return;
  }
  busy = true;
  try {
    do {
      rerun = false;
      if (!running || Date.now() < pausedUntil) return;
      let round: EmbeddingRound;
      do {
        round = await processEmbeddingBatch();
        lastRunAt = new Date();
        if (round.embedded || round.unchanged) lastError = null;
      } while (running && round.claimed > 0 && round.failed < round.claimed && Date.now() >= pausedUntil);
    } while (rerun && running);
  } catch (err) {
    lastError = (err as Error).message.slice(0, 300);
    console.error('[semantic] embedding round failed:', (err as Error).message);
  } finally {
    busy = false;
  }
};

/** Something became stale: embed it soon instead of at the next poll. Harmless when the worker doesn't run here. */
export function kickEmbeddingWorker() {
  if (!running || kickTimer) return;
  kickTimer = setTimeout(() => {
    kickTimer = null;
    current = drain();
  }, KICK_DELAY_MS);
  kickTimer.unref?.();
}

export const embeddingWorkerState = () => ({ running, lastRunAt, lastError });

/**
 * Starts the worker: products from before semantic search are queued once, then due ones are embedded every
 * SEMANTIC_EMBEDDING_POLL_MS (and soon after each edit). Returns the function that stops it after the current round.
 */
export const startEmbeddingWorker = () => {
  const config = semanticSearchConfig();
  if (!config.configured || !config.workerOn) return async () => {};
  running = true;
  current = queueMissingEmbeddings()
    .then((queued) => {
      if (queued) console.log(`[semantic] ${queued} product(s) queued for their first embedding`);
    })
    .catch((err: Error) => console.error('[semantic] queueing products failed:', err.message))
    .then(drain);
  const timer = setInterval(() => {
    current = drain();
  }, config.workerPollMs);
  timer.unref?.();
  return async () => {
    running = false;
    clearInterval(timer);
    if (kickTimer) clearTimeout(kickTimer);
    kickTimer = null;
    await current;
  };
};

/** Embeds every due product now, round after round (the setup script). Returns the totals. */
export const syncAllEmbeddings = async (onRound?: (round: EmbeddingRound) => void) => {
  const total: EmbeddingRound = { claimed: 0, embedded: 0, unchanged: 0, failed: 0 };
  for (;;) {
    const round = await processEmbeddingBatch();
    onRound?.(round);
    for (const key of Object.keys(total) as (keyof EmbeddingRound)[]) total[key] += round[key];
    // Nothing left, or everything failed (the next try is minutes away): stop.
    if (!round.claimed || round.failed === round.claimed) return total;
  }
};
