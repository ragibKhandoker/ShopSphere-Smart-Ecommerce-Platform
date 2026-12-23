import type {
  EvaluationBaseline as BaselineJson,
  EvaluationCase as CaseJson,
  EvaluationCompareResponse,
  EvaluationMetrics,
  EvaluationResult as ResultJson,
  EvaluationRun as RunJson,
  EvaluationStrategy,
  EvaluationTrendPoint,
  RegressionReport,
} from '@shopsphere/shared';
import mongoose from 'mongoose';
import { assistantEvaluationConfig } from '../../config/assistantEvaluation.ts';
import EvaluationBaseline from '../../models/EvaluationBaseline.ts';
import EvaluationCase from '../../models/EvaluationCase.ts';
import EvaluationDataset from '../../models/EvaluationDataset.ts';
import EvaluationResult from '../../models/EvaluationResult.ts';
import EvaluationRun from '../../models/EvaluationRun.ts';
import Product, { LISTED } from '../../models/Product.js';
import type { BeforeJson } from '../../utils/apiResponse.ts';
import { compareMetrics, qualityOf } from './assistant-evaluation.service.ts';

// What the admin pages read (docs/ASSISTANT_EVALUATION.md): runs, cases, results and baselines as JSON, the overview
// and the strategy comparison. Every figure is read from stored runs and results; nothing is computed for show.

type Doc = Record<string, unknown> & { _id: unknown };
const iso = (d: unknown) => (d ? new Date(d as string) : null);

/** Product names by id (one query), and whether each is still in the shop. */
export const productNames = async (ids: string[]) => {
  const unique = [...new Set(ids)].filter((id) => mongoose.isValidObjectId(id));
  if (!unique.length) return new Map<string, { title: string; listed: boolean }>();
  const [all, listed] = await Promise.all([
    Product.find({ _id: { $in: unique } }).select('title').lean<{ _id: unknown; title: string }[]>(),
    Product.find({ _id: { $in: unique }, ...LISTED }).select('_id').lean<{ _id: unknown }[]>(),
  ]);
  const shown = new Set(listed.map((p) => String(p._id)));
  return new Map(all.map((p) => [String(p._id), { title: p.title, listed: shown.has(String(p._id)) }]));
};

export const runJson = (r: Doc, datasetName = ''): BeforeJson<RunJson> => ({
  id: String(r._id),
  datasetId: String(r.dataset),
  datasetName,
  label: (r.label as string) ?? '',
  strategies: r.strategies as EvaluationStrategy[],
  selection: r.selection as RunJson['selection'],
  k: r.k as number,
  useHints: Boolean(r.useHints),
  status: r.status as RunJson['status'],
  progress: { done: (r.progress as { done: number })?.done ?? 0, total: (r.progress as { total: number })?.total ?? 0 },
  totalCases: (r.cases as unknown[])?.length ?? 0,
  metrics: (r.metrics as RunJson['metrics']) ?? {},
  thresholds: r.thresholds as RunJson['thresholds'],
  violations: (r.violations as RunJson['violations']) ?? [],
  regression: (r.regression as RunJson['regression']) ?? [],
  config: (r.config as RunJson['config']) ?? null,
  catalogChanged: Boolean(r.catalogAtStart && r.catalogAtEnd && r.catalogAtStart !== r.catalogAtEnd),
  error: (r.error as string) ?? null,
  cancelRequested: Boolean(r.cancelRequested),
  createdBy: r.createdBy ? String(r.createdBy) : null,
  createdAt: iso(r.createdAt)!,
  startedAt: iso(r.startedAt),
  completedAt: iso(r.completedAt),
});

/** Runs with their dataset names. */
export const runsJson = async (runs: Doc[]) => {
  const datasets = await EvaluationDataset.find({ _id: { $in: [...new Set(runs.map((r) => String(r.dataset)))] } }).select('name').lean<{ _id: unknown; name: string }[]>();
  const names = new Map(datasets.map((d) => [String(d._id), d.name]));
  return runs.map((r) => runJson(r, names.get(String(r.dataset)) ?? ''));
};

export const casesJson = async (cases: Doc[]): Promise<BeforeJson<CaseJson>[]> => {
  const names = await productNames(cases.flatMap((c) => ((c.expectedProducts as { product: unknown }[]) ?? []).map((e) => String(e.product))));
  return cases.map((c) => ({
    id: String(c._id),
    datasetId: String(c.dataset),
    caseId: c.caseId as string,
    query: c.query as string,
    queryCategory: c.queryCategory as string,
    expectedProducts: ((c.expectedProducts as { product: unknown; grade: 1 | 2 | 3 }[]) ?? []).map((e) => {
      const p = names.get(String(e.product));
      return { productId: String(e.product), grade: e.grade, title: p?.title ?? null, listed: p?.listed ?? false };
    }),
    expectedCategories: (c.expectedCategories as string[]) ?? [],
    expectedAttributes: (c.expectedAttributes as string[]) ?? [],
    expectedIntent: (c.expectedIntent as string) ?? '',
    maxPrice: (c.maxPrice as number | null) ?? null,
    minRelevance: c.minRelevance as number,
    judgeByMetadata: Boolean(c.judgeByMetadata),
    priority: c.priority as CaseJson['priority'],
    active: Boolean(c.active),
    createdAt: iso(c.createdAt)!,
    updatedAt: iso(c.updatedAt)!,
  }));
};

export const resultsJson = async (results: Doc[]): Promise<BeforeJson<ResultJson>[]> => {
  type Retrieved = { product: unknown; rank: number; grade: 0 | 1 | 2 | 3; fitsIntent: boolean; score: number };
  type Expected = { product: unknown; grade: 1 | 2 | 3 };
  const names = await productNames(results.flatMap((r) => [...((r.retrieved as Retrieved[]) ?? []), ...((r.expectedProducts as Expected[]) ?? [])].map((p) => String(p.product))));
  return results.map((r) => {
    const retrieved = ((r.retrieved as Retrieved[]) ?? []).map((p) => ({
      productId: String(p.product),
      title: names.get(String(p.product))?.title ?? '(deleted product)',
      rank: p.rank,
      grade: p.grade,
      fitsIntent: p.fitsIntent,
      score: p.score,
    }));
    const expected = ((r.expectedProducts as Expected[]) ?? []).map((e) => ({ productId: String(e.product), grade: e.grade, title: names.get(String(e.product))?.title ?? null }));
    const returned = new Set(retrieved.map((p) => p.productId));
    return {
      id: String(r._id),
      runId: String(r.run),
      caseId: String(r.case),
      caseRef: r.caseRef as string,
      strategy: r.strategy as EvaluationStrategy,
      query: r.query as string,
      expectedProducts: expected,
      retrieved,
      relevantRetrieved: retrieved.filter((p) => p.grade > 0).map((p) => p.productId),
      irrelevantRetrieved: retrieved.filter((p) => p.grade === 0).map((p) => p.productId),
      missed: expected.filter((e) => !returned.has(e.productId)).map((e) => e.productId),
      metrics: r.metrics as ResultJson['metrics'],
      intent: { score: (r.intent as { score: number | null })?.score ?? null, mismatchedCategories: (r.intent as { mismatchedCategories: string[] })?.mismatchedCategories ?? [] },
      latencyMs: r.latencyMs as number,
      searchMode: (r.searchMode as ResultJson['searchMode']) ?? null,
      fallbackUsed: Boolean(r.fallbackUsed),
      fallbackReason: (r.fallbackReason as ResultJson['fallbackReason']) ?? null,
      totalResults: (r.totalResults as number) ?? 0,
      passed: Boolean(r.passed),
      failureReason: (r.failureReason as ResultJson['failureReason']) ?? null,
      error: (r.error as string) ?? null,
    };
  });
};

export const baselineJson = (b: Doc): BeforeJson<BaselineJson> => ({
  id: String(b._id),
  datasetId: String(b.dataset),
  runId: String(b.run),
  strategy: b.strategy as EvaluationStrategy,
  label: (b.label as string) ?? '',
  metrics: b.metrics as EvaluationMetrics,
  config: (b.config as BaselineJson['config']) ?? null,
  active: Boolean(b.active),
  createdAt: iso(b.createdAt)!,
});

// ---------- Baselines ----------

export type BaselineOutcome =
  | { ok: true; baseline: Doc }
  | { ok: false; why: 'run_not_found' | 'not_finished' | 'worse'; current?: number | null; candidate?: number | null };

/**
 * Saves a completed run's figures for one strategy as the dataset's baseline for that strategy. A run worse than the
 * current baseline (by NDCG@5, else F1, else precision@5) needs `force`: a worse result never replaces a good one by
 * itself.
 */
export const saveBaseline = async ({ runId, strategy, label, force }: { runId: string; strategy: EvaluationStrategy; label?: string; force?: boolean }, userId: string | null): Promise<BaselineOutcome> => {
  const run = await EvaluationRun.findById(runId).lean<{ _id: mongoose.Types.ObjectId; status: string; dataset: mongoose.Types.ObjectId; metrics: Record<string, EvaluationMetrics>; config: unknown; label: string }>();
  if (!run) return { ok: false, why: 'run_not_found' };
  const metrics = run.metrics?.[strategy];
  if (run.status !== 'completed' || !metrics) return { ok: false, why: 'not_finished' };
  const current = await EvaluationBaseline.findOne({ dataset: run.dataset, strategy, active: true }).lean<{ metrics: EvaluationMetrics }>();
  if (current && !force) {
    const before = qualityOf(current.metrics);
    const now = qualityOf(metrics);
    if (before !== null && (now === null || now < before)) return { ok: false, why: 'worse', current: before, candidate: now };
  }
  // The old one is kept as history; the unique index on active baselines keeps it to one active per strategy.
  await EvaluationBaseline.updateMany({ dataset: run.dataset, strategy, active: true }, { $set: { active: false } });
  const made = await EvaluationBaseline.create({
    dataset: run.dataset,
    run: run._id,
    strategy,
    label: label || run.label || `Run of ${new Date().toISOString().slice(0, 10)}`,
    metrics,
    config: run.config,
    active: true,
    createdBy: userId,
  });
  return { ok: true, baseline: made.toObject() as unknown as Doc };
};

// ---------- Comparison ----------

type BestKey = keyof EvaluationCompareResponse['best'];
const BEST: { key: BestKey; pick: (m: EvaluationMetrics) => number | null; higher: boolean }[] = [
  { key: 'precision5', pick: (m) => m.precision5, higher: true },
  { key: 'recall5', pick: (m) => m.recall5, higher: true },
  { key: 'f1', pick: (m) => m.f1, higher: true },
  { key: 'mrr', pick: (m) => m.mrr, higher: true },
  { key: 'ndcg5', pick: (m) => m.ndcg5, higher: true },
  { key: 'avgLatency', pick: (m) => m.latency.avg, higher: false },
  { key: 'zeroResultRate', pick: (m) => m.zeroResultRate, higher: false },
  { key: 'errorRate', pick: (m) => m.errorRate, higher: false },
];

/** For each metric, the strategy with the best value; null on a tie for first or with fewer than two to compare. */
export const bestStrategies = (rows: { strategy: EvaluationStrategy; metrics: EvaluationMetrics }[]) => {
  const best: EvaluationCompareResponse['best'] = {};
  for (const { key, pick, higher } of BEST) {
    const known = rows.map((r) => ({ s: r.strategy, v: pick(r.metrics) })).filter((x): x is { s: EvaluationStrategy; v: number } => x.v !== null);
    if (known.length < 2) {
      best[key] = null;
      continue;
    }
    known.sort((a, b) => (higher ? b.v - a.v : a.v - b.v));
    best[key] = known[0].v === known[1].v ? null : known[0].s;
  }
  return best;
};

/** A run's strategies side by side, and each against its baseline or against another run. null: not found. */
export const compareRun = async (runId: string, againstRunId?: string) => {
  const run = await EvaluationRun.findById(runId).lean<Doc>();
  if (!run) return null;
  const [json] = await runsJson([run]);
  const metrics = (run.metrics ?? {}) as Partial<Record<EvaluationStrategy, EvaluationMetrics>>;
  const strategies = (run.strategies as EvaluationStrategy[]).filter((s) => metrics[s]).map((s) => ({ strategy: s, metrics: metrics[s]! }));

  let against: { kind: 'baseline' | 'run'; reports: RegressionReport[] } | null = null;
  if (againstRunId) {
    const other = await EvaluationRun.findById(againstRunId).lean<Doc>();
    if (!other) return { notFound: 'against' as const };
    const otherMetrics = (other.metrics ?? {}) as Partial<Record<EvaluationStrategy, EvaluationMetrics>>;
    const { regressionThreshold } = assistantEvaluationConfig();
    against = {
      kind: 'run',
      reports: strategies
        .filter((row) => otherMetrics[row.strategy])
        .map((row) => {
          const changes = compareMetrics(otherMetrics[row.strategy]!, row.metrics, regressionThreshold);
          return {
            strategy: row.strategy,
            baselineId: '',
            baselineRunId: String(other._id),
            baselineLabel: (other.label as string) || 'Earlier run',
            threshold: regressionThreshold,
            changes,
            regressions: changes.filter((c) => c.status === 'regressed').length,
            improvements: changes.filter((c) => c.status === 'improved').length,
          };
        }),
    };
  } else if ((run.regression as RegressionReport[] | undefined)?.length) {
    against = { kind: 'baseline', reports: run.regression as RegressionReport[] };
  }
  return { run: json, strategies, best: bestStrategies(strategies), against };
};

// ---------- Overview ----------

const TREND_RUNS = 20;

export const evaluationOverview = async (datasetId?: string) => {
  const config = assistantEvaluationConfig();
  const scope = datasetId ? { dataset: new mongoose.Types.ObjectId(datasetId) } : {};
  const [runs, cases, activeCases, datasets, latestDoc, activeDocs, recent, baselines] = await Promise.all([
    EvaluationRun.countDocuments(scope),
    EvaluationCase.countDocuments(scope),
    EvaluationCase.countDocuments({ ...scope, active: true }),
    EvaluationDataset.estimatedDocumentCount(),
    EvaluationRun.findOne({ ...scope, status: 'completed' }).sort({ completedAt: -1 }).lean<Doc>(),
    EvaluationRun.find({ ...scope, status: { $in: ['queued', 'running'] } }).sort({ createdAt: 1 }).lean<Doc[]>(),
    EvaluationRun.find({ ...scope, status: 'completed' }).sort({ completedAt: -1 }).limit(TREND_RUNS).select('label strategies metrics completedAt').lean<Doc[]>(),
    EvaluationBaseline.find({ ...scope, active: true } as Record<string, unknown>).sort({ createdAt: -1 }).lean<Doc[]>(),
  ]);

  let latest = null;
  if (latestDoc) {
    const [run] = await runsJson([latestDoc]);
    const metrics = (latestDoc.metrics ?? {}) as Partial<Record<EvaluationStrategy, EvaluationMetrics>>;
    // Hybrid is what shoppers get by default: shown first when the run has it.
    const strategy = (metrics.hybrid ? 'hybrid' : (latestDoc.strategies as EvaluationStrategy[]).find((s) => metrics[s])) as EvaluationStrategy | undefined;
    if (strategy) latest = { run, strategy, metrics: metrics[strategy]! };
  }
  const trend: BeforeJson<EvaluationTrendPoint>[] = recent
    .reverse()
    .flatMap((r) =>
      (r.strategies as EvaluationStrategy[]).flatMap((s) => {
        const m = (r.metrics as Partial<Record<EvaluationStrategy, EvaluationMetrics>>)?.[s];
        return m
          ? [{ runId: String(r._id), label: (r.label as string) ?? '', completedAt: iso(r.completedAt)!, strategy: s, precision5: m.precision5, recall5: m.recall5, f1: m.f1, ndcg5: m.ndcg5, mrr: m.mrr, avgLatency: m.latency.avg, passed: m.passed, failed: m.failed }]
          : [];
      }),
    );
  return {
    enabled: config.enabled,
    totals: { runs, cases, activeCases, datasets },
    latest,
    regressionCount: ((latestDoc?.regression as RegressionReport[] | undefined) ?? []).reduce((n, r) => n + r.regressions, 0),
    active: await runsJson(activeDocs),
    trend,
    baselines: baselines.map(baselineJson),
    settings: { defaultK: config.defaultK, maxCasesPerRun: config.maxCasesPerRun, maxConcurrentRuns: config.maxConcurrentRuns, regressionThreshold: config.regressionThreshold, thresholds: config.thresholds },
  };
};

/** Results of a run, paged, failures first. */
export const runResults = async (runId: string, q: { strategy?: EvaluationStrategy; passed?: boolean; page: number; limit: number }) => {
  const filter: Record<string, unknown> = { run: new mongoose.Types.ObjectId(runId) };
  if (q.strategy) filter.strategy = q.strategy;
  if (q.passed !== undefined) filter.passed = q.passed;
  const [docs, total] = await Promise.all([
    EvaluationResult.find(filter).sort({ passed: 1, caseRef: 1, strategy: 1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean<Doc[]>(),
    EvaluationResult.countDocuments(filter),
  ]);
  return { results: await resultsJson(docs), page: q.page, limit: q.limit, total, pages: Math.ceil(total / q.limit) };
};

/** Case counts per dataset. */
export const datasetCounts = async (ids: unknown[]) => {
  const rows = await EvaluationCase.aggregate<{ _id: unknown; total: number; active: number }>([
    { $match: { dataset: { $in: ids } } },
    { $group: { _id: '$dataset', total: { $sum: 1 }, active: { $sum: { $cond: ['$active', 1, 0] } } } },
  ]);
  return new Map(rows.map((r) => [String(r._id), r]));
};
