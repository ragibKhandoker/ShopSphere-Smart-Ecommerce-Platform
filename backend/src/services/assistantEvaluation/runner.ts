import type { EvaluationMetrics, EvaluationRunRequest, EvaluationSelection, EvaluationStrategy, RegressionReport } from '@shopsphere/shared';
import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { assistantEvaluationConfig } from '../../config/assistantEvaluation.ts';
import EvaluationBaseline from '../../models/EvaluationBaseline.ts';
import EvaluationCase from '../../models/EvaluationCase.ts';
import EvaluationDataset from '../../models/EvaluationDataset.ts';
import EvaluationResult from '../../models/EvaluationResult.ts';
import EvaluationRun from '../../models/EvaluationRun.ts';
import {
  catalogFingerprint,
  checkThresholds,
  compareMetrics,
  evaluateBatch,
  searchConfigSnapshot,
  summarize,
  type CaseEvaluation,
  type CaseInput,
} from './assistant-evaluation.service.ts';

// Runs of the evaluation suite in the background (docs/ASSISTANT_EVALUATION.md). POST /run only queues a run (202);
// a worker on any server claims it, runs its searches one at a time with a short pause (ASSISTANT_EVALUATION_CASE_DELAY_MS)
// so shoppers' searches always come first, stores each result as it goes and updates the progress the page polls.
//
//   - At most ASSISTANT_EVALUATION_MAX_CONCURRENT_RUNS runs are queued or running at once, over every server.
//   - A run is claimed atomically (queued → running) with a lock the worker renews after every search. A run whose
//     lock ran out (its server crashed) is marked failed. On a graceful stop the run goes back to the queue.
//   - Cancelling: a queued run stops at once; a running one after the search in progress.

export class EvaluationError extends Error {
  readonly code: 'EVALUATION_DISABLED' | 'EVALUATION_DATASET_NOT_FOUND' | 'EVALUATION_BUSY' | 'EVALUATION_NO_CASES' | 'CONFLICT';
  readonly status: number;
  constructor(code: EvaluationError['code'], status: number, message: string) {
    super(message);
    this.name = 'EvaluationError';
    this.code = code;
    this.status = status;
  }
}

const ACTIVE = ['queued', 'running'] as const;

/** The cases a selection takes, in the order they were made. */
export const selectCases = async (datasetId: string, selection: EvaluationSelection) => {
  const filter: Record<string, unknown> = { dataset: datasetId };
  if (selection.type === 'cases') filter._id = { $in: selection.caseIds.map((id) => new mongoose.Types.ObjectId(id)) };
  else filter.active = true;
  if (selection.type === 'category') filter.queryCategory = selection.queryCategory.toLowerCase();
  if (selection.type === 'priority') filter.priority = selection.priority;
  return EvaluationCase.find(filter).sort({ createdAt: 1, _id: 1 }).select('_id').lean();
};

/** Queues a run. Throws EvaluationError when it can't be. */
export const createRun = async (input: EvaluationRunRequest, userId: string | null) => {
  const config = assistantEvaluationConfig();
  if (!config.enabled) throw new EvaluationError('EVALUATION_DISABLED', 503, 'The evaluation suite is turned off (ASSISTANT_EVALUATION_ENABLED=false).');
  const dataset = await EvaluationDataset.findById(input.datasetId).select('_id').lean();
  if (!dataset) throw new EvaluationError('EVALUATION_DATASET_NOT_FOUND', 404, 'That dataset wasn’t found.');
  if ((await EvaluationRun.countDocuments({ status: { $in: ACTIVE } })) >= config.maxConcurrentRuns) {
    throw new EvaluationError('EVALUATION_BUSY', 409, 'Another evaluation is already queued or running. Wait for it to finish or cancel it.');
  }
  const cases = await selectCases(input.datasetId, input.selection);
  if (!cases.length) throw new EvaluationError('EVALUATION_NO_CASES', 409, 'There are no active cases to run for that selection.');
  if (cases.length > config.maxCasesPerRun) {
    throw new EvaluationError('CONFLICT', 409, `That selection has ${cases.length} cases; one run can take at most ${config.maxCasesPerRun} (ASSISTANT_EVALUATION_MAX_CASES_PER_RUN).`);
  }
  const strategies = [...new Set(input.strategies)];
  const run = await EvaluationRun.create({
    dataset: input.datasetId,
    label: input.label ?? '',
    strategies,
    selection: input.selection,
    cases: cases.map((c) => c._id),
    k: input.k ?? config.defaultK,
    useHints: input.useHints ?? true,
    progress: { done: 0, total: cases.length * strategies.length },
    thresholds: config.thresholds,
    createdBy: userId,
  });
  // Two admins at the same moment: both passed the count. The later one gives way.
  const ahead = await EvaluationRun.countDocuments({ status: { $in: ACTIVE }, $or: [{ createdAt: { $lt: run.createdAt } }, { createdAt: run.createdAt, _id: { $lt: run._id } }] });
  if (ahead >= config.maxConcurrentRuns) {
    await EvaluationRun.deleteOne({ _id: run._id });
    throw new EvaluationError('EVALUATION_BUSY', 409, 'Another evaluation is already queued or running. Wait for it to finish or cancel it.');
  }
  kickEvaluationWorker();
  return run;
};

/** Cancels a run: at once when queued, after the search in progress when running. null: not found. */
export const cancelRun = async (runId: string) => {
  const queued = await EvaluationRun.findOneAndUpdate({ _id: runId, status: 'queued' }, { $set: { status: 'cancelled', cancelRequested: true, completedAt: new Date() } }, { new: true });
  if (queued) return queued;
  return EvaluationRun.findOneAndUpdate({ _id: runId }, { $set: { cancelRequested: true } }, { new: true });
};

/** Running runs whose server stopped renewing the lock: failed. */
export const recoverStaleRuns = async () => {
  const { modifiedCount } = await EvaluationRun.updateMany(
    { status: 'running', lockedUntil: { $lt: new Date() } },
    { $set: { status: 'failed', error: 'The server running this evaluation stopped before it finished.', completedAt: new Date(), lockToken: null } },
  );
  return modifiedCount;
};

let stopping = false;

/** Regression reports of each strategy against its active baseline. */
export const regressionAgainstBaselines = async (datasetId: string, metrics: Partial<Record<EvaluationStrategy, EvaluationMetrics>>, excludeRunId?: string): Promise<RegressionReport[]> => {
  const { regressionThreshold } = assistantEvaluationConfig();
  const baselines = await EvaluationBaseline.find({ dataset: new mongoose.Types.ObjectId(datasetId), active: true, strategy: { $in: Object.keys(metrics) } } as Record<string, unknown>).lean();
  return baselines
    .filter((b) => String(b.run) !== excludeRunId)
    .map((b) => {
      const changes = compareMetrics(b.metrics as EvaluationMetrics, metrics[b.strategy as EvaluationStrategy]!, regressionThreshold);
      return {
        strategy: b.strategy as EvaluationStrategy,
        baselineId: String(b._id),
        baselineRunId: String(b.run),
        baselineLabel: b.label,
        threshold: regressionThreshold,
        changes,
        regressions: changes.filter((c) => c.status === 'regressed').length,
        improvements: changes.filter((c) => c.status === 'improved').length,
      };
    });
};

/** Takes the oldest queued run and runs it to the end. Returns its id, or null when nothing was queued. */
export const processNextRun = async (): Promise<string | null> => {
  const config = assistantEvaluationConfig();
  if (!config.enabled) return null;
  await recoverStaleRuns();
  const token = randomUUID();
  const run = await EvaluationRun.findOneAndUpdate(
    { status: 'queued' },
    { $set: { status: 'running', lockToken: token, lockedUntil: new Date(Date.now() + config.staleMs), startedAt: new Date(), error: null } },
    { sort: { createdAt: 1 }, new: true },
  );
  if (!run) return null;
  const mine = { _id: run._id, lockToken: token };
  const renew = () => ({ lockedUntil: new Date(Date.now() + assistantEvaluationConfig().staleMs) });

  try {
    const [cases, configSnapshot, catalogAtStart] = await Promise.all([
      EvaluationCase.find({ _id: { $in: run.cases } }).lean<CaseInput[]>(),
      searchConfigSnapshot(),
      catalogFingerprint(),
    ]);
    // In the order chosen; a case deleted since is skipped.
    const order = new Map(run.cases.map((id, i) => [String(id), i]));
    cases.sort((a, b) => (order.get(String(a._id)) ?? 0) - (order.get(String(b._id)) ?? 0));
    const strategies = run.strategies as EvaluationStrategy[];
    await EvaluationRun.updateOne(mine, { $set: { config: configSnapshot, catalogAtStart, 'progress.total': cases.length * strategies.length, ...renew() } });

    let lost = false;
    let cancelled = false;
    let done = 0;
    const results: CaseEvaluation[] = await evaluateBatch(cases, strategies, { k: run.k, useHints: run.useHints }, {
      pauseMs: config.caseDelayMs,
      onResult: async (r) => {
        await EvaluationResult.updateOne({ run: run._id, case: r.case, strategy: r.strategy }, { $set: { ...r, run: run._id } }, { upsert: true });
        done++;
        const { matchedCount } = await EvaluationRun.updateOne(mine, { $set: { 'progress.done': done, ...renew() } });
        if (!matchedCount) lost = true;
      },
      shouldStop: async () => {
        if (lost || stopping) return true;
        const now = await EvaluationRun.findById(run._id).select('cancelRequested').lean<{ cancelRequested?: boolean }>();
        cancelled = Boolean(now?.cancelRequested);
        return cancelled;
      },
    });
    if (lost) return String(run._id); // another server took over (our lock ran out): leave it alone

    if (stopping && !cancelled) {
      // Graceful shutdown: back to the queue; the next server starts it again (results are replaced, not doubled).
      await EvaluationRun.updateOne(mine, { $set: { status: 'queued', lockToken: null, lockedUntil: null, 'progress.done': 0, startedAt: null } });
      return String(run._id);
    }

    const metrics: Partial<Record<EvaluationStrategy, EvaluationMetrics>> = {};
    for (const s of strategies) {
      const own = results.filter((r) => r.strategy === s);
      if (own.length) metrics[s] = summarize(own);
    }
    const violations = checkThresholds(metrics, run.thresholds as Parameters<typeof checkThresholds>[1]);
    const regression = cancelled ? [] : await regressionAgainstBaselines(String(run.dataset), metrics);
    await EvaluationRun.updateOne(mine, {
      $set: {
        status: cancelled ? 'cancelled' : 'completed',
        metrics,
        violations,
        regression,
        catalogAtEnd: await catalogFingerprint(),
        completedAt: new Date(),
        lockToken: null,
        lockedUntil: null,
      },
    });
  } catch (err) {
    console.error('[evaluation] run failed:', (err as Error).message);
    await EvaluationRun.updateOne(mine, { $set: { status: 'failed', error: (err as Error).message.slice(0, 500), completedAt: new Date(), lockToken: null, lockedUntil: null } });
  }
  return String(run._id);
};

// ---------- The worker ----------

let timer: ReturnType<typeof setInterval> | null = null;
let current: Promise<unknown> = Promise.resolve();
let busy = false;

const drain = async () => {
  if (busy || stopping) return;
  busy = true;
  try {
    while (!stopping && (await processNextRun())) {
      /* next queued run */
    }
  } catch (err) {
    console.error('[evaluation] worker round failed:', (err as Error).message);
  } finally {
    busy = false;
  }
};

/** A run was queued: start it now instead of at the next poll. Harmless when the worker doesn't run here. */
export const kickEvaluationWorker = () => {
  if (!timer) return;
  current = current.then(drain);
};

/** server.js. Returns the stop function for a graceful shutdown. */
export const startEvaluationWorker = () => {
  if (process.env.ASSISTANT_EVALUATION_WORKER === 'off') return async () => {};
  stopping = false;
  timer = setInterval(() => kickEvaluationWorker(), assistantEvaluationConfig().pollMs);
  timer.unref?.();
  kickEvaluationWorker();
  return async () => {
    stopping = true;
    if (timer) clearInterval(timer);
    timer = null;
    // The search in progress finishes, then the run goes back to the queue. Bounded, so shutdown never hangs.
    await Promise.race([current, new Promise((resolve) => setTimeout(resolve, 8000).unref?.())]);
  };
};

/** Tests: the stop flag back to normal. */
export const resetEvaluationWorker = () => {
  stopping = false;
};
