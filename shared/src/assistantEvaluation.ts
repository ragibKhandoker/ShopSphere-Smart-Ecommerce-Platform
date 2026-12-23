// /api/v1/admin/assistant-evaluation: the evaluation suite of Smart search (docs/ASSISTANT_EVALUATION.md). Test
// queries with their expected products are run against the real search service, and the answers are scored with
// deterministic retrieval metrics. Admins only. Kept apart from shopper analytics.
import type { ApiOk, IsoDate } from './common.ts';
import type { SemanticSearchMode, SemanticUnavailableReason } from './semanticSearch.ts';

/** The strategy a case is run with: semantic (meaning only), keyword (words only) or hybrid (both, RRF). */
export type EvaluationStrategy = SemanticSearchMode;
export type EvaluationPriority = 'high' | 'medium' | 'low';
/** 1 slightly relevant, 2 relevant, 3 highly relevant. (0 irrelevant is "not listed".) */
export type RelevanceGrade = 1 | 2 | 3;
export type EvaluationRunStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
export type EvaluationFailureReason = 'error' | 'no_results' | 'no_relevant_in_top_k' | 'below_threshold' | 'intent_mismatch';

// ---------- Datasets ----------

export interface EvaluationDataset {
  id: string;
  name: string;
  description: string;
  /** Cases in it, and how many are active. */
  caseCount: number;
  activeCount: number;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

export interface EvaluationDatasetRequest {
  name: string;
  description?: string;
}

export type EvaluationDatasetsResponse = ApiOk<{ datasets: EvaluationDataset[] }>;
export type EvaluationDatasetResponse = ApiOk<{ dataset: EvaluationDataset }>;

// ---------- Cases ----------

export interface ExpectedProduct {
  productId: string;
  grade: RelevanceGrade;
  /** Filled in by the API: the product's name now, or null when it was deleted or is no longer in the shop. */
  title?: string | null;
  listed?: boolean;
}

export interface EvaluationCase {
  id: string;
  datasetId: string;
  /** Readable id, "TC-012", unique in the dataset. */
  caseId: string;
  query: string;
  /** A label to group cases by, e.g. "shoes", "budget", "gifts". */
  queryCategory: string;
  expectedProducts: ExpectedProduct[];
  /** Category slugs a fitting product belongs to (sub-categories included). */
  expectedCategories: string[];
  /** Words a fitting product's text should contain, e.g. "wireless", "running". */
  expectedAttributes: string[];
  /** A manual label of what the shopper wants, e.g. "affordable laptop for study". Shown, not scored by itself. */
  expectedIntent: string;
  /** A fitting product costs at most this (৳), e.g. for "cheap". */
  maxPrice: number | null;
  /** 0-1: the case passes when NDCG@K reaches this. */
  minRelevance: number;
  /**
   * Products that aren't listed as expected but fit the categories and attributes count as slightly relevant (grade 1).
   * Off: only the listed products are relevant.
   */
  judgeByMetadata: boolean;
  priority: EvaluationPriority;
  active: boolean;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

export interface EvaluationCaseRequest {
  datasetId: string;
  query: string;
  queryCategory?: string;
  expectedProducts?: { productId: string; grade: RelevanceGrade }[];
  expectedCategories?: string[];
  expectedAttributes?: string[];
  expectedIntent?: string;
  maxPrice?: number | null;
  minRelevance?: number;
  judgeByMetadata?: boolean;
  priority?: EvaluationPriority;
  active?: boolean;
}

export type EvaluationCaseUpdate = Partial<Omit<EvaluationCaseRequest, 'datasetId'>>;

export interface EvaluationCaseQuery {
  datasetId?: string;
  queryCategory?: string;
  priority?: EvaluationPriority;
  active?: boolean;
  search?: string;
  page?: number;
  limit?: number;
}

export type EvaluationCasesResponse = ApiOk<{ cases: EvaluationCase[]; categories: string[]; page: number; limit: number; total: number; pages: number }>;
export type EvaluationCaseResponse = ApiOk<{ case: EvaluationCase }>;

// ---------- Runs ----------

/** Which cases a run takes: all active ones, the chosen ones, or the active ones of a category or priority. */
export type EvaluationSelection =
  | { type: 'all' }
  | { type: 'cases'; caseIds: string[] }
  | { type: 'category'; queryCategory: string }
  | { type: 'priority'; priority: EvaluationPriority };

export interface EvaluationRunRequest {
  datasetId: string;
  /** One strategy, or several to compare them on the same cases. */
  strategies: EvaluationStrategy[];
  selection: EvaluationSelection;
  /** The K for pass/fail, F1@K and hit rate. Precision and recall are always @3, @5 and @10. */
  k?: number;
  /** Read prices and "in stock" from the query's words, as the shop does. Default true. */
  useHints?: boolean;
  label?: string;
}

/** The figures of one strategy in a run. Averages are over the cases; null when nothing to average. */
export interface EvaluationMetrics {
  cases: number;
  passed: number;
  failed: number;
  precision3: number | null;
  precision5: number | null;
  precision10: number | null;
  /** Over cases with expected products only. */
  recall3: number | null;
  recall5: number | null;
  recall10: number | null;
  /** F1 of precision@K and recall@K. */
  f1: number | null;
  mrr: number | null;
  ndcg5: number | null;
  ndcg10: number | null;
  /** Share of cases with a relevant product in the top K. */
  hitRate: number | null;
  /** Deterministic intent check: share of top-K products that fit the case's categories, attributes and price. */
  intentScore: number | null;
  latency: { avg: number | null; median: number | null; p95: number | null; p99: number | null };
  /** Shares (0-1) of the cases. */
  errorRate: number | null;
  fallbackRate: number | null;
  embeddingFailureRate: number | null;
  vectorFailureRate: number | null;
  zeroResultRate: number | null;
}

export interface PerformanceThresholds {
  maxAvgLatencyMs: number;
  maxP95LatencyMs: number;
  maxErrorRate: number;
}

export interface PerformanceViolation {
  strategy: EvaluationStrategy;
  metric: 'avgLatency' | 'p95Latency' | 'errorRate';
  value: number;
  limit: number;
}

/** What the search was set up with when the run started, to tell what changed between runs. */
export interface SearchConfigSnapshot {
  embeddingModel: string;
  dimensions: number;
  minSemanticScore: number;
  rrfK: number;
  semanticWeight: number;
  keywordWeight: number;
  exactNameWeight: number;
  keywordEngine: 'atlas_search' | 'regex';
  semanticAvailable: boolean;
  semanticUnavailableReason: SemanticUnavailableReason | null;
}

export type RegressionMetric = 'precision5' | 'recall5' | 'f1' | 'mrr' | 'ndcg5' | 'hitRate' | 'avgLatency' | 'p95Latency' | 'errorRate' | 'fallbackRate';

export interface MetricChange {
  metric: RegressionMetric;
  baseline: number | null;
  current: number | null;
  /** current − baseline. */
  absolute: number | null;
  /** (current − baseline) / baseline; null when the baseline is 0 or missing. */
  relative: number | null;
  /** higher is better for quality, lower is better for latency and rates. */
  direction: 'higher_better' | 'lower_better';
  status: 'improved' | 'regressed' | 'unchanged' | 'not_comparable';
}

export interface RegressionReport {
  strategy: EvaluationStrategy;
  baselineId: string;
  baselineRunId: string;
  baselineLabel: string;
  threshold: number;
  changes: MetricChange[];
  regressions: number;
  improvements: number;
}

export interface EvaluationRun {
  id: string;
  datasetId: string;
  datasetName: string;
  label: string;
  strategies: EvaluationStrategy[];
  selection: EvaluationSelection;
  k: number;
  useHints: boolean;
  status: EvaluationRunStatus;
  progress: { done: number; total: number };
  totalCases: number;
  /** Per strategy. */
  metrics: Partial<Record<EvaluationStrategy, EvaluationMetrics>>;
  thresholds: PerformanceThresholds;
  violations: PerformanceViolation[];
  regression: RegressionReport[];
  config: SearchConfigSnapshot | null;
  /** The product catalogue changed while the run went on: compare its strategies with care. */
  catalogChanged: boolean;
  error: string | null;
  cancelRequested: boolean;
  createdBy: string | null;
  createdAt: IsoDate;
  startedAt: IsoDate | null;
  completedAt: IsoDate | null;
}

export interface EvaluationRunQuery {
  datasetId?: string;
  status?: EvaluationRunStatus;
  page?: number;
  limit?: number;
}

export type EvaluationRunsResponse = ApiOk<{ runs: EvaluationRun[]; page: number; limit: number; total: number; pages: number }>;
export type EvaluationRunResponse = ApiOk<{ run: EvaluationRun }>;

// ---------- Results ----------

export interface RetrievedProduct {
  productId: string;
  title: string;
  rank: number;
  /** 0 irrelevant ... 3 highly relevant, as judged for this case. */
  grade: 0 | RelevanceGrade;
  /** Fits the case's categories, attributes and price (the intent check). */
  fitsIntent: boolean;
  /** The search's own relevance (0-1), for reference. */
  score: number;
}

export interface EvaluationResult {
  id: string;
  runId: string;
  caseId: string;
  caseRef: string;
  strategy: EvaluationStrategy;
  query: string;
  expectedProducts: { productId: string; grade: RelevanceGrade; title: string | null }[];
  retrieved: RetrievedProduct[];
  relevantRetrieved: string[];
  irrelevantRetrieved: string[];
  /** Expected products the search didn't return in the top 10. */
  missed: string[];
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
  totalResults: number;
  passed: boolean;
  failureReason: EvaluationFailureReason | null;
  error: string | null;
}

export interface EvaluationResultsQuery {
  strategy?: EvaluationStrategy;
  passed?: boolean;
  page?: number;
  limit?: number;
}

export type EvaluationResultsResponse = ApiOk<{ results: EvaluationResult[]; page: number; limit: number; total: number; pages: number }>;

// ---------- Baselines, comparison, overview ----------

export interface EvaluationBaseline {
  id: string;
  datasetId: string;
  runId: string;
  strategy: EvaluationStrategy;
  label: string;
  metrics: EvaluationMetrics;
  config: SearchConfigSnapshot | null;
  active: boolean;
  createdAt: IsoDate;
}

export interface EvaluationBaselineRequest {
  runId: string;
  strategy: EvaluationStrategy;
  label?: string;
  /** Save it even when it is worse than the current baseline. */
  force?: boolean;
}

export type EvaluationBaselineResponse = ApiOk<{ baseline: EvaluationBaseline }>;

export interface StrategyComparisonRow {
  strategy: EvaluationStrategy;
  metrics: EvaluationMetrics;
}

/** GET /compare?runId=  (strategies of one run, and each against its baseline) or ?runId=&againstRunId= */
export type EvaluationCompareResponse = ApiOk<{
  run: EvaluationRun;
  strategies: StrategyComparisonRow[];
  /** Per metric of the comparison, the strategy that did best (null on a tie or with nothing to compare). */
  best: Partial<Record<'precision5' | 'recall5' | 'f1' | 'mrr' | 'ndcg5' | 'avgLatency' | 'zeroResultRate' | 'errorRate', EvaluationStrategy | null>>;
  against: { kind: 'baseline' | 'run'; reports: RegressionReport[] } | null;
}>;

export interface EvaluationTrendPoint {
  runId: string;
  label: string;
  completedAt: IsoDate;
  strategy: EvaluationStrategy;
  precision5: number | null;
  recall5: number | null;
  f1: number | null;
  ndcg5: number | null;
  mrr: number | null;
  avgLatency: number | null;
  passed: number;
  failed: number;
}

export type EvaluationOverviewResponse = ApiOk<{
  enabled: boolean;
  totals: { runs: number; cases: number; activeCases: number; datasets: number };
  /** The last completed run, and its first strategy's figures. */
  latest: { run: EvaluationRun; strategy: EvaluationStrategy; metrics: EvaluationMetrics } | null;
  /** Metrics that got worse than the baseline in the last completed run. */
  regressionCount: number;
  active: EvaluationRun[];
  trend: EvaluationTrendPoint[];
  baselines: EvaluationBaseline[];
  settings: { defaultK: number; maxCasesPerRun: number; maxConcurrentRuns: number; regressionThreshold: number; thresholds: PerformanceThresholds };
}>;
