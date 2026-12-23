import { randomUUID } from 'node:crypto';
import { searchAnalyticsConfig } from '../../config/searchAnalytics.ts';
import SemanticSearchEvent from '../../models/SemanticSearchEvent.ts';
import { DAY_MS } from '../../utils/days.ts';

// Writes search events (models/SemanticSearchEvent.ts, docs/SEARCH_ANALYTICS.md) without ever slowing a search down:
//
//   - record() only puts the event in memory and returns at once; nothing a search waits for can fail here.
//   - Every SEARCH_ANALYTICS_FLUSH_MS the waiting events are written in one insertMany (unordered: a bad one doesn't
//     stop the rest). If the database fails, they are kept and tried again later, with growing pauses (backoff with
//     jitter, up to a minute). At most SEARCH_ANALYTICS_MAX_BUFFER wait; past it the oldest are dropped and counted.
//   - On shutdown (server.js) whatever is waiting is written once more before the database closes.
//
// In memory: events not yet written are lost if the process crashes (a few seconds' worth at most). Analytics that
// must never be lost would need a queue outside the process; for a dashboard of trends this is the right trade.

export interface SearchEventInput {
  query: string | null;
  normalizedQuery: string | null;
  owner: string | null;
  signedIn: boolean;
  requestedMode: 'hybrid' | 'semantic' | 'keyword';
  searchMode: 'hybrid' | 'semantic' | 'keyword';
  semanticUsed: boolean;
  fallbackUsed: boolean;
  fallbackReason: string | null;
  errorStage: string | null;
  emptySemanticFallback: boolean;
  resultCount: number;
  responseTimeMs: number;
  embeddingLatencyMs: number | null;
  vectorSearchLatencyMs: number | null;
  keywordSearchLatencyMs: number | null;
  cached: boolean;
  embeddingCached: boolean;
}

export interface StoredSearchEvent extends SearchEventInput {
  searchId: string;
  feedback: 'positive' | 'negative' | null;
  at: Date;
  expiresAt: Date;
}

let buffer: StoredSearchEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let flushing: Promise<void> | null = null;
let failures = 0;
let dropped = 0;
let written = 0;
let lastError: string | null = null;

const MAX_PAUSE_MS = 60_000;

/** The pause before the next write: the flush interval, longer after failures (with up to 25% jitter). */
const nextPause = () => {
  const { flushMs } = searchAnalyticsConfig();
  const base = failures ? Math.min(MAX_PAUSE_MS, flushMs * 2 ** failures) : flushMs;
  return Math.round(base * (1 + Math.random() * 0.25));
};

const schedule = () => {
  if (timer || !buffer.length) return;
  timer = setTimeout(() => {
    timer = null;
    void flushSearchEvents();
  }, nextPause());
  // Never keeps the process alive by itself (tests, scripts).
  timer.unref?.();
};

/**
 * Keeps a search event, to be written soon. Returns its searchId, or null when search analytics are off
 * (SEARCH_ANALYTICS_ENABLED=false). Never throws, never waits.
 */
export const recordSearchEvent = (input: SearchEventInput, at = new Date()): string | null => {
  const config = searchAnalyticsConfig();
  if (!config.enabled) return null;
  const event: StoredSearchEvent = { ...input, searchId: randomUUID(), feedback: null, at, expiresAt: new Date(at.getTime() + config.retentionDays * DAY_MS) };
  buffer.push(event);
  if (buffer.length > config.maxBuffer) {
    const over = buffer.length - config.maxBuffer;
    buffer.splice(0, over);
    dropped += over;
  }
  schedule();
  return event.searchId;
};

/** Writes what is waiting. Safe to call at any time; calls at once share one write. */
export const flushSearchEvents = async (): Promise<void> => {
  if (flushing) return flushing;
  if (!buffer.length) return;
  const batch = buffer;
  buffer = [];
  flushing = (async () => {
    try {
      await SemanticSearchEvent.insertMany(batch, { ordered: false });
      written += batch.length;
      failures = 0;
      lastError = null;
    } catch (err) {
      const e = err as Error & { code?: number; insertedDocs?: unknown[]; writeErrors?: { err?: { code?: number }; code?: number; index?: number }[] };
      const writeErrors = e.writeErrors ?? [];
      if (writeErrors.length) {
        // The database answered: the rest went in (unordered). Duplicates are events an earlier try did write;
        // anything else would fail the same way again, so it isn't kept.
        const lost = writeErrors.filter((w) => (w.err?.code ?? w.code) !== 11000).length;
        written += batch.length - lost;
        dropped += lost;
        failures = 0;
        if (lost) console.error(`[search analytics] ${lost} event(s) refused by the database: ${e.message?.slice(0, 200)}`);
      } else {
        failures++;
        lastError = e.message?.slice(0, 300) ?? 'unknown error';
        // Keep them for the next try, in order and within the limit.
        const { maxBuffer } = searchAnalyticsConfig();
        buffer = [...batch, ...buffer];
        if (buffer.length > maxBuffer) {
          dropped += buffer.length - maxBuffer;
          buffer = buffer.slice(buffer.length - maxBuffer);
        }
        console.error(`[search analytics] writing ${batch.length} event(s) failed (try ${failures}), kept for later: ${lastError}`);
      }
    } finally {
      flushing = null;
      schedule();
    }
  })();
  return flushing;
};

/** A search event by its id: one still waiting in memory, else the stored one. */
export const findSearchEvent = async (searchId: string): Promise<StoredSearchEvent | null> => {
  const waiting = buffer.find((e) => e.searchId === searchId);
  if (waiting) return waiting;
  return SemanticSearchEvent.findOne({ searchId }).lean<StoredSearchEvent>();
};

/** Copies a feedback rating onto its search event, waiting in memory or stored. */
export const setSearchEventFeedback = async (searchId: string, rating: 'positive' | 'negative') => {
  const waiting = buffer.find((e) => e.searchId === searchId);
  if (waiting) {
    waiting.feedback = rating;
    return;
  }
  // Being written right now: wait for it, so the update finds the stored event.
  if (flushing) await flushing;
  const again = buffer.find((e) => e.searchId === searchId);
  if (again) {
    again.feedback = rating;
    return;
  }
  await SemanticSearchEvent.updateOne({ searchId }, { $set: { feedback: rating } });
};

/** For the admin and the logs. */
export const searchRecorderState = () => ({ waiting: buffer.length, written, dropped, failures, lastError });

/** server.js: write what is waiting before the database closes. Bounded, so a dead database can't hold up shutdown. */
export const stopSearchRecorder = async (timeoutMs = 5000) => {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (!buffer.length && !flushing) return;
  await Promise.race([
    (async () => {
      if (flushing) await flushing;
      if (buffer.length) await flushSearchEvents();
    })(),
    new Promise((resolve) => setTimeout(resolve, timeoutMs).unref?.()),
  ]);
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
};

/** Tests: forget everything waiting. */
export const resetSearchRecorder = () => {
  if (timer) clearTimeout(timer);
  timer = null;
  buffer = [];
  flushing = null;
  failures = 0;
  dropped = 0;
  written = 0;
  lastError = null;
};
