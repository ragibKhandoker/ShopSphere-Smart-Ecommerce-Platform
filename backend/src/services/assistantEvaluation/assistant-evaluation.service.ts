import type {
  EvaluationFailureReason,
  EvaluationMetrics,
  EvaluationStrategy,
  MetricChange,
  PerformanceThresholds,
  PerformanceViolation,
  RegressionMetric,
  SearchConfigSnapshot,
  SemanticSearchMode,
  SemanticUnavailableReason,
} from '@shopsphere/shared';
import mongoose from 'mongoose';
import { semanticSearchConfig } from '../../config/semanticSearch.ts';
import Product from '../../models/Product.js';
import { loadCategoryTree, type CategoryTree } from '../categoryTree.ts';
import { keywordEngine, semanticReadiness, semanticSearch } from '../semanticSearch/hybridSearch.ts';
import { hasIntentCriteria, intentChecker, type IntentProduct } from './intent.ts';
import { f1Score, hitAtK, mean, median, ndcgAtK, percentile, precisionAtK, recallAtK, reciprocalRank, relativeChange, round4, share } from './metrics.ts';

// The evaluation service of Smart search (docs/ASSISTANT_EVALUATION.md). It runs a case's query through the REAL search
// service (services/semanticSearch/hybridSearch.ts semanticSearch) with the chosen strategy, and scores what came back:
//
//   - never through the HTTP controller, so nothing is recorded in shopper search analytics;
//   - with the ranking cache off (cache: false): every case is a real search, and shoppers' cache isn't touched. Query
//     embeddings are still cached (MongoDB semanticqueries), so a run doesn't pay OpenAI twice for the same query;
//   - the semantic strategy with the empty-result policy pinned to "none": its scores are of meaning only.
//
// Scores are deterministic (metrics.ts, intent.ts): no AI model judges the results.

export const MAX_RESULTS = 10;

/** A case as the service needs it. */
export interface CaseInput {
  _id: mongoose.Types.ObjectId | string;
  caseId: string;
  query: string;
  expectedProducts: { product: mongoose.Types.ObjectId | string; grade: number }[];
  expectedCategories: string[];
  expectedAttributes: string[];
  maxPrice: number | null;
  minRelevance: number;
  judgeByMetadata: boolean;
}

export interface EvaluateOptions {
  k: number;
  useHints: boolean;
  /** Loaded once per batch. */
  tree?: CategoryTree;
}

export interface CaseEvaluation {
  case: string;
  caseRef: string;
  strategy: EvaluationStrategy;
  query: string;
  expectedProducts: { product: string; grade: number }[];
  retrieved: { product: string; rank: number; grade: 0 | 1 | 2 | 3; fitsIntent: boolean; score: number }[];
  metrics: {
    precision3: number;
    precision5: number;
    precision10: number;
    recall3: number | null;
    recall5: number | null;
    recall10: number | null;
    f1: number | null;
    reciprocalRank: number;
    ndcg5: number | null;
    ndcg10: number | null;
    hit: boolean;
  };
  intent: { score: number | null; mismatchedCategories: string[] };
  latencyMs: number;
  searchMode: SemanticSearchMode | null;
  fallbackUsed: boolean;
  fallbackReason: SemanticUnavailableReason | null;
  errorStage: string | null;
  totalResults: number;
  passed: boolean;
  failureReason: EvaluationFailureReason | null;
  error: string | null;
}

const INTENT_FIELDS = 'title brand categoryId category subcategory tags highlights shortDescription description price';

/** Grades of a ranked list for a case: the listed grade, else 1 for a product that fits (judgeByMetadata), else 0. */
export const gradeResults = (ids: string[], fits: boolean[], c: Pick<CaseInput, 'expectedProducts' | 'judgeByMetadata'>) => {
  const expected = new Map(c.expectedProducts.map((e) => [String(e.product), e.grade]));
  const grades = ids.map((id, i) => (expected.get(id) ?? (c.judgeByMetadata && fits[i] ? 1 : 0)) as 0 | 1 | 2 | 3);
  // Ideal: every known relevant product: the expected ones, plus those that fit and weren't listed.
  const ideal = [...expected.values(), ...(c.judgeByMetadata ? ids.filter((id, i) => !expected.has(id) && fits[i]).map(() => 1) : [])];
  return { grades, ideal, isExpected: ids.map((id) => expected.has(id)) };
};

/** The metrics of one ranked list. */
export const scoreRanking = (grades: number[], ideal: number[], isExpected: boolean[], totalExpected: number, k: number) => {
  const precision = (n: number) => precisionAtK(grades, n);
  const recall = (n: number) => recallAtK(isExpected, n, totalExpected);
  return {
    precision3: precision(3),
    precision5: precision(5),
    precision10: precision(10),
    recall3: recall(3),
    recall5: recall(5),
    recall10: recall(10),
    f1: f1Score(precision(k), recall(k)),
    reciprocalRank: reciprocalRank(grades),
    ndcg5: ndcgAtK(grades, ideal, 5),
    ndcg10: ndcgAtK(grades, ideal, 10),
    ndcgK: ndcgAtK(grades, ideal, k),
    hit: hitAtK(grades, k),
  };
};

/** Why a case failed, or null when it passed. */
export const failureOf = (
  e: { error: string | null; totalResults: number; totalExpected: number; hit: boolean; ndcgK: number | null; intentScore: number | null },
  minRelevance: number,
): EvaluationFailureReason | null => {
  if (e.error) return 'error';
  if (e.totalResults === 0) return 'no_results';
  if (e.totalExpected > 0 && !e.hit) return 'no_relevant_in_top_k';
  if (e.ndcgK !== null) return e.ndcgK >= minRelevance ? null : 'below_threshold';
  // No graded products to score against: the intent check decides.
  return e.intentScore !== null && e.intentScore >= minRelevance ? null : 'intent_mismatch';
};

/** One case with one strategy, through the real search service. Never throws for a search failure: it's recorded. */
export const evaluateCase = async (c: CaseInput, strategy: EvaluationStrategy, { k, useHints, tree }: EvaluateOptions): Promise<CaseEvaluation> => {
  const categories = tree ?? (await loadCategoryTree());
  const base = {
    case: String(c._id),
    caseRef: c.caseId,
    strategy,
    query: c.query,
    expectedProducts: c.expectedProducts.map((e) => ({ product: String(e.product), grade: e.grade })),
  };
  const started = performance.now();
  let answer: Awaited<ReturnType<typeof semanticSearch>>;
  try {
    answer = await semanticSearch(
      { q: c.query, mode: strategy, page: 1, limit: MAX_RESULTS, filters: {}, useHints },
      { cache: false, ...(strategy === 'semantic' && { emptySemanticFallback: 'none' as const }) },
    );
  } catch (err) {
    const latencyMs = Math.round(performance.now() - started);
    return {
      ...base,
      retrieved: [],
      metrics: { precision3: 0, precision5: 0, precision10: 0, recall3: c.expectedProducts.length ? 0 : null, recall5: c.expectedProducts.length ? 0 : null, recall10: c.expectedProducts.length ? 0 : null, f1: c.expectedProducts.length ? 0 : null, reciprocalRank: 0, ndcg5: null, ndcg10: null, hit: false },
      intent: { score: null, mismatchedCategories: [] },
      latencyMs,
      searchMode: null,
      fallbackUsed: false,
      fallbackReason: null,
      errorStage: null,
      totalResults: 0,
      passed: false,
      failureReason: 'error',
      // Only the error's kind and message, never a stack.
      error: `${(err as Error)?.name ?? 'Error'}: ${(err as Error)?.message ?? 'unknown'}`.slice(0, 300),
    };
  }
  const latencyMs = Math.round(performance.now() - started);

  const ids = answer.results.map((r) => r.product.id);
  const scores = answer.results.map((r) => r.score.relevance);
  const docs = ids.length ? await Product.find({ _id: { $in: ids } }).select(INTENT_FIELDS).lean<IntentProduct[]>() : [];
  const byId = new Map(docs.map((d) => [String(d._id), d]));
  const checker = intentChecker(c, categories);
  const fits = ids.map((id) => {
    const doc = byId.get(id);
    return doc ? checker.fits(doc) : false;
  });

  const { grades, ideal, isExpected } = gradeResults(ids, fits, c);
  const scored = scoreRanking(grades, ideal, isExpected, c.expectedProducts.length, k);
  const topK = ids.slice(0, k);
  const intentScore = hasIntentCriteria(c) && topK.length ? fits.slice(0, k).filter(Boolean).length / topK.length : hasIntentCriteria(c) ? 0 : null;
  const mismatched = [...new Set(topK.map((id) => (byId.get(id) ? checker.wrongCategory(byId.get(id)!) : null)).filter((n): n is string => Boolean(n)))];
  const failureReason = failureOf({ error: null, totalResults: answer.total, totalExpected: c.expectedProducts.length, hit: scored.hit, ndcgK: scored.ndcgK, intentScore }, c.minRelevance);
  const fallbackUsed = strategy !== 'keyword' && !answer.search.semantic.used;

  return {
    ...base,
    retrieved: ids.map((product, i) => ({ product, rank: i + 1, grade: grades[i], fitsIntent: fits[i], score: scores[i] })),
    metrics: {
      precision3: round4(scored.precision3)!,
      precision5: round4(scored.precision5)!,
      precision10: round4(scored.precision10)!,
      recall3: round4(scored.recall3),
      recall5: round4(scored.recall5),
      recall10: round4(scored.recall10),
      f1: round4(scored.f1),
      reciprocalRank: round4(scored.reciprocalRank)!,
      ndcg5: round4(scored.ndcg5),
      ndcg10: round4(scored.ndcg10),
      hit: scored.hit,
    },
    intent: { score: round4(intentScore), mismatchedCategories: mismatched },
    latencyMs,
    searchMode: answer.search.mode,
    fallbackUsed,
    fallbackReason: fallbackUsed ? (answer.search.semantic.reason ?? 'embedding_failed') : null,
    errorStage: fallbackUsed ? answer.metrics.errorStage : null,
    totalResults: answer.total,
    passed: failureReason === null,
    failureReason,
    error: null,
  };
};

/** Several cases with several strategies, one search at a time (each case with every strategy back to back). */
export const evaluateBatch = async (
  cases: CaseInput[],
  strategies: EvaluationStrategy[],
  options: Omit<EvaluateOptions, 'tree'>,
  hooks: { onResult?: (r: CaseEvaluation) => Promise<void> | void; shouldStop?: () => Promise<boolean> | boolean; pauseMs?: number } = {},
): Promise<CaseEvaluation[]> => {
  const tree = await loadCategoryTree();
  const out: CaseEvaluation[] = [];
  for (const c of cases) {
    for (const strategy of strategies) {
      if (hooks.shouldStop && (await hooks.shouldStop())) return out;
      const result = await evaluateCase(c, strategy, { ...options, tree });
      out.push(result);
      await hooks.onResult?.(result);
      if (hooks.pauseMs) await new Promise((resolve) => setTimeout(resolve, hooks.pauseMs));
    }
  }
  return out;
};

// ---------- Summaries ----------

const EMBEDDING_REASONS = new Set<string>(['timeout', 'rate_limited', 'provider_unavailable', 'embedding_failed', 'busy', 'circuit_open']);

type SummaryInput = Pick<CaseEvaluation, 'metrics' | 'intent' | 'latencyMs' | 'fallbackUsed' | 'fallbackReason' | 'errorStage' | 'totalResults' | 'passed' | 'error' | 'expectedProducts'>;

/** The figures of one strategy over its case results. */
export const summarize = (results: SummaryInput[]): EvaluationMetrics => {
  const n = results.length;
  const avg = (pick: (r: SummaryInput) => number | null) => round4(mean(results.map(pick)));
  const latencies = results.map((r) => r.latencyMs);
  const withExpected = results.filter((r) => r.expectedProducts.length > 0);
  const embeddingFailures = results.filter((r) => r.fallbackUsed && r.fallbackReason && EMBEDDING_REASONS.has(r.fallbackReason) && r.errorStage !== 'vector').length;
  const vectorFailures = results.filter((r) => r.fallbackUsed && (r.fallbackReason === 'vector_search_failed' || r.errorStage === 'vector')).length;
  const rate = (count: number) => round4(share(count, n));
  return {
    cases: n,
    passed: results.filter((r) => r.passed).length,
    failed: results.filter((r) => !r.passed).length,
    precision3: avg((r) => r.metrics.precision3),
    precision5: avg((r) => r.metrics.precision5),
    precision10: avg((r) => r.metrics.precision10),
    recall3: round4(mean(withExpected.map((r) => r.metrics.recall3))),
    recall5: round4(mean(withExpected.map((r) => r.metrics.recall5))),
    recall10: round4(mean(withExpected.map((r) => r.metrics.recall10))),
    f1: avg((r) => r.metrics.f1),
    mrr: avg((r) => r.metrics.reciprocalRank),
    ndcg5: avg((r) => r.metrics.ndcg5),
    ndcg10: avg((r) => r.metrics.ndcg10),
    hitRate: rate(results.filter((r) => r.metrics.hit).length),
    intentScore: avg((r) => r.intent.score),
    latency: {
      avg: latencies.length ? Math.round(mean(latencies)!) : null,
      median: median(latencies),
      p95: percentile(latencies, 95),
      p99: percentile(latencies, 99),
    },
    errorRate: rate(results.filter((r) => r.error).length),
    fallbackRate: rate(results.filter((r) => r.fallbackUsed).length),
    embeddingFailureRate: rate(embeddingFailures),
    vectorFailureRate: rate(vectorFailures),
    zeroResultRate: rate(results.filter((r) => !r.error && r.totalResults === 0).length),
  };
};

/** Performance targets a strategy missed. */
export const checkThresholds = (metrics: Partial<Record<EvaluationStrategy, EvaluationMetrics>>, t: PerformanceThresholds): PerformanceViolation[] => {
  const out: PerformanceViolation[] = [];
  for (const [strategy, m] of Object.entries(metrics) as [EvaluationStrategy, EvaluationMetrics][]) {
    if (m.latency.avg !== null && m.latency.avg > t.maxAvgLatencyMs) out.push({ strategy, metric: 'avgLatency', value: m.latency.avg, limit: t.maxAvgLatencyMs });
    if (m.latency.p95 !== null && m.latency.p95 > t.maxP95LatencyMs) out.push({ strategy, metric: 'p95Latency', value: m.latency.p95, limit: t.maxP95LatencyMs });
    if (m.errorRate !== null && m.errorRate > t.maxErrorRate) out.push({ strategy, metric: 'errorRate', value: m.errorRate, limit: t.maxErrorRate });
  }
  return out;
};

// ---------- Regression ----------

const COMPARED: { metric: RegressionMetric; direction: MetricChange['direction']; pick: (m: EvaluationMetrics) => number | null }[] = [
  { metric: 'precision5', direction: 'higher_better', pick: (m) => m.precision5 },
  { metric: 'recall5', direction: 'higher_better', pick: (m) => m.recall5 },
  { metric: 'f1', direction: 'higher_better', pick: (m) => m.f1 },
  { metric: 'mrr', direction: 'higher_better', pick: (m) => m.mrr },
  { metric: 'ndcg5', direction: 'higher_better', pick: (m) => m.ndcg5 },
  { metric: 'hitRate', direction: 'higher_better', pick: (m) => m.hitRate },
  { metric: 'avgLatency', direction: 'lower_better', pick: (m) => m.latency.avg },
  { metric: 'p95Latency', direction: 'lower_better', pick: (m) => m.latency.p95 },
  { metric: 'errorRate', direction: 'lower_better', pick: (m) => m.errorRate },
  { metric: 'fallbackRate', direction: 'lower_better', pick: (m) => m.fallbackRate },
];

/**
 * Each metric of `current` against `baseline`. A metric regressed when it moved the wrong way by more than `threshold`
 * (relative, e.g. 0.05 = 5 %). From a baseline of 0, a rate (error, fallback) that rises at all past the threshold in
 * absolute terms counts too, since a relative change can't be computed.
 */
export const compareMetrics = (baseline: EvaluationMetrics, current: EvaluationMetrics, threshold: number): MetricChange[] =>
  COMPARED.map(({ metric, direction, pick }) => {
    const b = pick(baseline);
    const c = pick(current);
    if (b === null || c === null) return { metric, baseline: b, current: c, absolute: null, relative: null, direction, status: 'not_comparable' as const };
    const absolute = round4(c - b)!;
    const relative = round4(relativeChange(b, c));
    const better = direction === 'higher_better' ? c > b : c < b;
    const moved = relative !== null ? Math.abs(relative) > threshold : Math.abs(absolute) > threshold;
    return { metric, baseline: b, current: c, absolute, relative, direction, status: !moved || absolute === 0 ? ('unchanged' as const) : better ? ('improved' as const) : ('regressed' as const) };
  });

/** The quality score used to tell whether a run is worse than the baseline: NDCG@5, else F1, else precision@5. */
export const qualityOf = (m: EvaluationMetrics) => m.ndcg5 ?? m.f1 ?? m.precision5;

// ---------- Context ----------

export const searchConfigSnapshot = async (): Promise<SearchConfigSnapshot> => {
  const c = semanticSearchConfig();
  const [readiness, engine] = await Promise.all([semanticReadiness(), keywordEngine()]);
  return {
    embeddingModel: c.model,
    dimensions: c.dimensions,
    minSemanticScore: c.minSemanticScore,
    rrfK: c.rrfK,
    semanticWeight: c.semanticWeight,
    keywordWeight: c.keywordWeight,
    exactNameWeight: c.exactNameWeight,
    keywordEngine: engine,
    semanticAvailable: readiness.ready,
    semanticUnavailableReason: readiness.ready ? null : readiness.reason,
  };
};

/** The catalogue's state: how many products, and the last change. Differs when products changed. */
export const catalogFingerprint = async () => {
  const [count, last] = await Promise.all([
    Product.estimatedDocumentCount(),
    Product.findOne().sort({ updatedAt: -1 }).select('updatedAt').lean<{ updatedAt?: Date }>(),
  ]);
  return `${count}:${last?.updatedAt ? new Date(last.updatedAt).toISOString() : '-'}`;
};

