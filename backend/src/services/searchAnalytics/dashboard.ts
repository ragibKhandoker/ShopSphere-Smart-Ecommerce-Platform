import type {
  FailedSearchKind,
  FailedSearchQuery,
  PopularSearchQuery,
  SearchAnalyticsRange,
  SearchAnalyticsWindow,
  SearchFeedbackEntry,
  SearchFeedbackRating,
  SearchFeedbackReason,
  SearchTrendPoint,
  SemanticUnavailableReason,
} from '@shopsphere/shared';
import type { PipelineStage } from 'mongoose';
import { searchAnalyticsConfig } from '../../config/searchAnalytics.ts';
import SearchFeedback from '../../models/SearchFeedback.ts';
import SemanticSearchEvent from '../../models/SemanticSearchEvent.ts';
import type { BeforeJson } from '../../utils/apiResponse.ts';
import { betweenDays, DAY_MS, today } from '../../utils/days.ts';
import { embeddingBreaker } from '../semanticSearch/circuitBreaker.ts';
import { flushSearchEvents } from './recorder.ts';

// Admin > Search analytics (docs/SEARCH_ANALYTICS.md): every figure is worked out from the stored search events and
// feedback of the period asked for. Nothing is estimated or made up: an empty period shows zeros, and a rate with
// nothing to divide by is null ("—"), never 0 %.
//
// Formulas (all over Smart searches, i.e. first pages, of the period):
//   semantic rate      = searches that used meaning / searches
//   fallback rate      = searches that fell back to keywords / searches
//   zero-result rate   = searches with no results / searches
//   satisfaction       = positive feedback / feedback submitted   (NOT / searches: most people don't answer)
//   response rate      = searches with feedback / searches
//   averages           = over the searches that have the figure (a search answered from the cache has no
//                        embedding time; one in keyword mode has no vector search time)

const TZ = 'Asia/Dhaka';
const HOUR_MS = 3_600_000;

export interface Window {
  range: SearchAnalyticsRange;
  from: Date;
  to: Date;
  unit: 'hour' | 'day';
}

/** The period of a range: 24h is the last 24 hours by the hour; the others are whole days in Bangladesh. */
export const windowOf = ({ range, from, to }: { range: SearchAnalyticsRange; from?: string; to?: string }, now = Date.now()): Window => {
  if (range === '24h') return { range, from: new Date(now - 24 * HOUR_MS), to: new Date(now), unit: 'hour' };
  if (range === 'custom') {
    const span = betweenDays(from, to)!;
    return { range, from: span.$gte!, to: new Date(Math.min(span.$lt!.getTime(), now)), unit: 'day' };
  }
  const days = range === '7d' ? 7 : range === '30d' ? 30 : 90;
  return { range, from: new Date(today(now) - (days - 1) * DAY_MS), to: new Date(now), unit: 'day' };
};

export const windowJson = (w: Window): BeforeJson<SearchAnalyticsWindow> => ({ range: w.range, from: w.from, to: w.to, unit: w.unit });

/** n / d as a percentage with one decimal; null when d is 0. */
export const rate = (n: number, d: number): number | null => (d > 0 ? Math.round((n / d) * 1000) / 10 : null);

/** An average in whole ms; null when there was nothing to average. */
const ms = (value: number | null | undefined): number | null => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null);

const inWindow = (w: Window) => ({ at: { $gte: w.from, $lt: w.to } });

const count = (condition: unknown) => ({ $sum: { $cond: [condition, 1, 0] } });
const COUNTS = {
  total: { $sum: 1 },
  semantic: count('$semanticUsed'),
  fallback: count('$fallbackUsed'),
  keywordRequested: count({ $eq: ['$requestedMode', 'keyword'] }),
  zeroResults: count({ $eq: ['$resultCount', 0] }),
  positive: count({ $eq: ['$feedback', 'positive'] }),
  negative: count({ $eq: ['$feedback', 'negative'] }),
  avgResponseMs: { $avg: '$responseTimeMs' },
  // Embedding + vector search, of searches that really used meaning (not answered from the ranking cache).
  avgSemanticMs: {
    $avg: {
      $cond: [
        { $and: ['$semanticUsed', { $not: ['$cached'] }, { $ne: ['$vectorSearchLatencyMs', null] }] },
        { $add: [{ $ifNull: ['$embeddingLatencyMs', 0] }, '$vectorSearchLatencyMs'] },
        null,
      ],
    },
  },
};

interface Counts {
  total: number;
  semantic: number;
  fallback: number;
  keywordRequested: number;
  zeroResults: number;
  positive: number;
  negative: number;
  avgResponseMs: number | null;
  avgSemanticMs: number | null;
}

const NO_COUNTS: Counts = { total: 0, semantic: 0, fallback: 0, keywordRequested: 0, zeroResults: 0, positive: 0, negative: 0, avgResponseMs: null, avgSemanticMs: null };

/** Events still waiting in memory are written first, so a figure includes the last few seconds. */
const fresh = () => flushSearchEvents().catch(() => {});

// ---------- Overview ----------

export const searchOverview = async (w: Window) => {
  await fresh();
  const match = inWindow(w);
  const [totals, queries, users] = await Promise.all([
    SemanticSearchEvent.aggregate<Counts & { avgEmbeddingMs: number | null; avgVectorMs: number | null; avgKeywordMs: number | null }>([
      { $match: match },
      {
        $group: {
          _id: null,
          ...COUNTS,
          avgEmbeddingMs: { $avg: { $cond: [{ $not: ['$cached'] }, '$embeddingLatencyMs', null] } },
          avgVectorMs: { $avg: { $cond: [{ $not: ['$cached'] }, '$vectorSearchLatencyMs', null] } },
          avgKeywordMs: { $avg: { $cond: [{ $not: ['$cached'] }, '$keywordSearchLatencyMs', null] } },
        },
      },
    ]),
    SemanticSearchEvent.aggregate<{ n: number }>([{ $match: { ...match, normalizedQuery: { $ne: null } } }, { $group: { _id: '$normalizedQuery' } }, { $count: 'n' }]),
    SemanticSearchEvent.aggregate<{ n: number }>([{ $match: { ...match, owner: { $ne: null } } }, { $group: { _id: '$owner' } }, { $count: 'n' }]),
  ]);
  const t = totals[0] ?? { ...NO_COUNTS, avgEmbeddingMs: null, avgVectorMs: null, avgKeywordMs: null };
  const feedback = t.positive + t.negative;
  return {
    window: windowJson(w),
    searches: {
      total: t.total,
      semantic: t.semantic,
      fallback: t.fallback,
      keywordRequested: t.keywordRequested,
      zeroResults: t.zeroResults,
      uniqueQueries: queries[0]?.n ?? 0,
      uniqueUsers: users[0]?.n ?? 0,
    },
    rates: { semantic: rate(t.semantic, t.total), fallback: rate(t.fallback, t.total), zeroResults: rate(t.zeroResults, t.total) },
    latency: {
      avgResponseMs: ms(t.avgResponseMs),
      avgSemanticMs: ms(t.avgSemanticMs),
      avgEmbeddingMs: ms(t.avgEmbeddingMs),
      avgVectorMs: ms(t.avgVectorMs),
      avgKeywordMs: ms(t.avgKeywordMs),
    },
    feedback: { total: feedback, positive: t.positive, negative: t.negative, satisfaction: rate(t.positive, feedback), responseRate: rate(feedback, t.total) },
  };
};

// ---------- Trends ----------

/** The start of every hour or Bangladesh day in the period, oldest first. */
export const bucketsOf = (w: Window): number[] => {
  const out: number[] = [];
  if (w.unit === 'hour') {
    for (let t = Math.floor(w.from.getTime() / HOUR_MS) * HOUR_MS; t < w.to.getTime(); t += HOUR_MS) out.push(t);
  } else {
    const DHAKA = 6 * HOUR_MS;
    for (let t = Math.floor((w.from.getTime() + DHAKA) / DAY_MS) * DAY_MS - DHAKA; t < w.to.getTime(); t += DAY_MS) out.push(t);
  }
  return out;
};

export const searchTrends = async (w: Window) => {
  await fresh();
  const bucket = w.unit === 'hour' ? { $dateTrunc: { date: '$at', unit: 'hour' } } : { $dateTrunc: { date: '$at', unit: 'day', timezone: TZ } };
  const rows = await SemanticSearchEvent.aggregate<Counts & { _id: Date }>([{ $match: inWindow(w) }, { $group: { _id: bucket, ...COUNTS } }] as PipelineStage[]);
  const byBucket = new Map(rows.map((r) => [new Date(r._id).getTime(), r]));
  const points: BeforeJson<SearchTrendPoint>[] = bucketsOf(w).map((at) => {
    const r = byBucket.get(at) ?? NO_COUNTS;
    return {
      at: new Date(at),
      searches: r.total,
      semantic: r.semantic,
      fallback: r.fallback,
      keywordRequested: r.keywordRequested,
      zeroResults: r.zeroResults,
      fallbackRate: rate(r.fallback, r.total),
      avgResponseMs: ms(r.avgResponseMs),
      avgSemanticMs: ms(r.avgSemanticMs),
      positive: r.positive,
      negative: r.negative,
    };
  });
  return { window: windowJson(w), points };
};

// ---------- Query lists ----------

interface Paging {
  page: number;
  limit: number;
}

const pageOf = ({ page, limit }: Paging, total: number) => ({ page, limit, total, pages: Math.ceil(total / limit) });

interface QueryRow {
  _id: string;
  query: string;
  searches: number;
  avgResults: number;
  semantic: number;
  fallback: number;
  zeroResults: number;
  slow: number;
  avgResponseMs: number;
  positive: number;
  negative: number;
  lastSearchedAt: Date;
}

/** Searches grouped by their normalized text (only those whose text was kept). */
const groupByQuery = (slowMs: number): PipelineStage[] => [
  { $sort: { at: -1 } },
  {
    $group: {
      _id: '$normalizedQuery',
      query: { $first: '$query' },
      searches: { $sum: 1 },
      avgResults: { $avg: '$resultCount' },
      semantic: COUNTS.semantic,
      fallback: COUNTS.fallback,
      zeroResults: COUNTS.zeroResults,
      slow: count({ $gte: ['$responseTimeMs', slowMs] }),
      avgResponseMs: COUNTS.avgResponseMs,
      positive: COUNTS.positive,
      negative: COUNTS.negative,
      lastSearchedAt: { $max: '$at' },
    },
  },
];

const paged = (rows: PipelineStage[], sort: Record<string, 1 | -1>, p: Paging): PipelineStage[] => [
  ...rows,
  { $sort: sort },
  { $facet: { rows: [{ $skip: (p.page - 1) * p.limit }, { $limit: p.limit }], total: [{ $count: 'n' }] } },
];

export const popularQueries = async (w: Window, p: Paging) => {
  await fresh();
  const { slowMs } = searchAnalyticsConfig();
  const [result, hidden] = await Promise.all([
    SemanticSearchEvent.aggregate<{ rows: QueryRow[]; total: { n: number }[] }>(
      paged([{ $match: { ...inWindow(w), normalizedQuery: { $ne: null } } }, ...groupByQuery(slowMs)], { searches: -1, lastSearchedAt: -1, _id: 1 }, p),
    ),
    SemanticSearchEvent.countDocuments({ ...inWindow(w), normalizedQuery: null }),
  ]);
  const { rows, total } = result[0] ?? { rows: [], total: [] };
  const queries: BeforeJson<PopularSearchQuery>[] = rows.map((r) => ({
    query: r.query,
    searches: r.searches,
    avgResults: Math.round(r.avgResults * 10) / 10,
    semantic: r.semantic,
    fallback: r.fallback,
    positive: r.positive,
    negative: r.negative,
    lastSearchedAt: r.lastSearchedAt,
  }));
  return { window: windowJson(w), queries, hiddenSearches: hidden, ...pageOf(p, total[0]?.n ?? 0) };
};

/** Which searches count as failed, for each list. */
const failedCondition = (kind: FailedSearchKind, slowMs: number): Record<string, unknown> => {
  switch (kind) {
    case 'zero_results':
      return { resultCount: 0 };
    case 'negative_feedback':
      return { feedback: 'negative' };
    case 'fallback':
      return { fallbackUsed: true };
    case 'slow':
      return { responseTimeMs: { $gte: slowMs } };
  }
};

const KIND_FIELD: Record<FailedSearchKind, keyof QueryRow> = { zero_results: 'zeroResults', negative_feedback: 'negative', fallback: 'fallback', slow: 'slow' };

export const failedSearches = async (w: Window, kind: FailedSearchKind, p: Paging) => {
  await fresh();
  const { slowMs } = searchAnalyticsConfig();
  const field = KIND_FIELD[kind];
  const [result, hidden] = await Promise.all([
    SemanticSearchEvent.aggregate<{ rows: QueryRow[]; total: { n: number }[] }>(
      paged(
        [{ $match: { ...inWindow(w), normalizedQuery: { $ne: null } } }, ...groupByQuery(slowMs), { $match: { [field]: { $gt: 0 } } }],
        { [field]: -1, searches: -1, lastSearchedAt: -1, _id: 1 },
        p,
      ),
    ),
    SemanticSearchEvent.countDocuments({ ...inWindow(w), normalizedQuery: null, ...failedCondition(kind, slowMs) }),
  ]);
  const { rows, total } = result[0] ?? { rows: [], total: [] };
  const queries: BeforeJson<FailedSearchQuery>[] = rows.map((r) => ({
    query: r.query,
    searches: r.searches,
    zeroResults: r.zeroResults,
    fallback: r.fallback,
    slow: r.slow,
    avgResponseMs: Math.round(r.avgResponseMs),
    positive: r.positive,
    negative: r.negative,
    lastSearchedAt: r.lastSearchedAt,
  }));
  return { window: windowJson(w), kind, slowMs, queries, hiddenSearches: hidden, ...pageOf(p, total[0]?.n ?? 0) };
};

// ---------- Feedback ----------

export const feedbackAnalytics = async (w: Window, p: Paging & { rating?: SearchFeedbackRating }) => {
  await fresh();
  const match = { searchedAt: { $gte: w.from, $lt: w.to } };
  const listMatch = { ...match, ...(p.rating && { rating: p.rating }) };
  const [byRating, reasons, entries, listed] = await Promise.all([
    SearchFeedback.aggregate<{ _id: SearchFeedbackRating; n: number }>([{ $match: match }, { $group: { _id: '$rating', n: { $sum: 1 } } }]),
    SearchFeedback.aggregate<{ _id: { reason: SearchFeedbackReason | null; rating: SearchFeedbackRating }; n: number }>([
      { $match: match },
      { $group: { _id: { reason: '$reason', rating: '$rating' }, n: { $sum: 1 } } },
      { $sort: { n: -1 } },
    ]),
    SearchFeedback.find(listMatch)
      .sort({ updatedAt: -1, _id: -1 })
      .skip((p.page - 1) * p.limit)
      .limit(p.limit)
      .lean<{ _id: unknown; query: string | null; rating: SearchFeedbackRating; reason: SearchFeedbackReason | null; comment: string | null; searchMode: SearchFeedbackEntry['searchMode']; fallbackUsed: boolean; resultCount: number; updatedAt: Date }[]>(),
    SearchFeedback.countDocuments(listMatch),
  ]);
  const positive = byRating.find((r) => r._id === 'positive')?.n ?? 0;
  const negative = byRating.find((r) => r._id === 'negative')?.n ?? 0;
  return {
    window: windowJson(w),
    summary: { total: positive + negative, positive, negative, satisfaction: rate(positive, positive + negative) },
    reasons: reasons.map((r) => ({ reason: r._id.reason ?? ('none' as const), rating: r._id.rating, count: r.n })),
    entries: entries.map(
      (e): BeforeJson<SearchFeedbackEntry> => ({
        id: String(e._id),
        query: e.query,
        rating: e.rating,
        reason: e.reason,
        comment: e.comment,
        searchMode: e.searchMode,
        fallbackUsed: e.fallbackUsed,
        resultCount: e.resultCount,
        createdAt: e.updatedAt,
      }),
    ),
    ...pageOf(p, listed),
  };
};

// ---------- Fallback ----------

export const fallbackStats = async (w: Window) => {
  await fresh();
  const [totals, reasons] = await Promise.all([
    SemanticSearchEvent.aggregate<{ total: number; fallback: number }>([{ $match: inWindow(w) }, { $group: { _id: null, total: COUNTS.total, fallback: COUNTS.fallback } }]),
    SemanticSearchEvent.aggregate<{ _id: SemanticUnavailableReason | null; n: number }>([
      { $match: { ...inWindow(w), fallbackUsed: true } },
      { $group: { _id: '$fallbackReason', n: { $sum: 1 } } },
      { $sort: { n: -1, _id: 1 } },
    ]),
  ]);
  const { total, fallback } = totals[0] ?? { total: 0, fallback: 0 };
  const circuit = embeddingBreaker.snapshot();
  return {
    window: windowJson(w),
    total,
    fallback,
    fallbackRate: rate(fallback, total),
    reasons: reasons.map((r) => ({ reason: r._id ?? ('embedding_failed' as const), count: r.n, share: rate(r.n, fallback) ?? 0 })),
    circuit,
  };
};
