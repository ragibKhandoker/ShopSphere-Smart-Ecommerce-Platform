import type {
  EvaluationBaselineResponse,
  EvaluationCaseResponse,
  EvaluationCasesResponse,
  EvaluationCompareResponse,
  EvaluationDatasetResponse,
  EvaluationDatasetsResponse,
  EvaluationOverviewResponse,
  EvaluationResultsResponse,
  EvaluationRunResponse,
  EvaluationRunsResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { assistantEvaluationConfig } from '../config/assistantEvaluation.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import EvaluationBaseline from '../models/EvaluationBaseline.ts';
import EvaluationCase from '../models/EvaluationCase.ts';
import EvaluationDataset from '../models/EvaluationDataset.ts';
import EvaluationResult from '../models/EvaluationResult.ts';
import EvaluationRun from '../models/EvaluationRun.ts';
import Product from '../models/Product.js';
import { baselineJson, casesJson, compareRun, datasetCounts, evaluationOverview, runResults, runsJson, saveBaseline } from '../services/assistantEvaluation/reports.ts';
import { cancelRun, createRun, EvaluationError } from '../services/assistantEvaluation/runner.ts';
import { audit } from '../services/auditLog.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { escapeRegex } from '../services/productListing.ts';
import {
  baselineRequest,
  caseIdRequest,
  caseRequest,
  casesRequest,
  caseUpdateRequest,
  compareRequest,
  datasetIdRequest,
  datasetRequest,
  datasetUpdateRequest,
  overviewRequest,
  resultsRequest,
  runIdRequest,
  runRequest,
  runsRequest,
} from '../validators/assistantEvaluationValidator.ts';

// Admin > Search evaluation (docs/ASSISTANT_EVALUATION.md). The work is in services/assistantEvaluation; these read
// the checked request and answer. Runs are only queued here: they run in the background.

const userIdOf = (req: Request) => (req as Request & { user?: { id?: string } }).user?.id ?? null;
const disabled = (res: Response) => fail(res, 503, 'EVALUATION_DISABLED', 'The evaluation suite is turned off (ASSISTANT_EVALUATION_ENABLED=false).');

/** Expected product ids that aren't products. */
const unknownProducts = async (ids: string[]) => {
  if (!ids.length) return [];
  const found = await Product.find({ _id: { $in: ids } }).select('_id').lean<{ _id: unknown }[]>();
  const known = new Set(found.map((p) => String(p._id)));
  return ids.filter((id) => !known.has(id));
};

const datasetJson = (d: { _id: unknown; name: string; description?: string; createdAt?: Date; updatedAt?: Date }, counts?: { total: number; active: number }) => ({
  id: String(d._id),
  name: d.name,
  description: d.description ?? '',
  caseCount: counts?.total ?? 0,
  activeCount: counts?.active ?? 0,
  createdAt: d.createdAt ?? new Date(),
  updatedAt: d.updatedAt ?? new Date(),
});

const isDuplicate = (err: unknown) => (err as { code?: number })?.code === 11000;

// ---------- Datasets ----------

// GET /datasets
export const listDatasets = async (_req: Request, res: Reply<EvaluationDatasetsResponse>) => {
  const datasets = await EvaluationDataset.find().sort({ createdAt: 1 }).lean();
  const counts = await datasetCounts(datasets.map((d) => d._id));
  res.json({ success: true, datasets: datasets.map((d) => datasetJson(d, counts.get(String(d._id)))) });
};

// POST /datasets
export const createDataset = async (req: Request, res: Reply<EvaluationDatasetResponse>) => {
  const { name, description } = validated(req, datasetRequest).body;
  try {
    const d = await EvaluationDataset.create({ name, description: description ?? '', createdBy: userIdOf(req) });
    res.status(201).json({ success: true, dataset: datasetJson(d.toObject()) });
  } catch (err) {
    if (isDuplicate(err)) return fail(res, 409, 'CONFLICT', 'A dataset with this name already exists.');
    throw err;
  }
};

// PATCH /datasets/:id
export const updateDataset = async (req: Request, res: Reply<EvaluationDatasetResponse>) => {
  const { params, body } = validated(req, datasetUpdateRequest);
  try {
    const d = await EvaluationDataset.findByIdAndUpdate(params.id, { $set: body }, { new: true }).lean();
    if (!d) return fail(res, 404, 'EVALUATION_DATASET_NOT_FOUND', 'Dataset not found');
    const counts = await datasetCounts([d._id]);
    res.json({ success: true, dataset: datasetJson(d, counts.get(String(d._id))) });
  } catch (err) {
    if (isDuplicate(err)) return fail(res, 409, 'CONFLICT', 'A dataset with this name already exists.');
    throw err;
  }
};

// DELETE /datasets/:id   With its cases, runs, results and baselines. Not while one of its runs is going on.
export const deleteDataset = async (req: Request, res: Response) => {
  const { id } = validated(req, datasetIdRequest).params;
  if (await EvaluationRun.exists({ dataset: id, status: { $in: ['queued', 'running'] } })) return fail(res, 409, 'EVALUATION_BUSY', 'One of this dataset’s evaluations is queued or running. Cancel it first.');
  const d = await EvaluationDataset.findByIdAndDelete(id);
  if (!d) return fail(res, 404, 'EVALUATION_DATASET_NOT_FOUND', 'Dataset not found');
  const runs = await EvaluationRun.find({ dataset: id }).select('_id').lean();
  await Promise.all([
    EvaluationCase.deleteMany({ dataset: id }),
    EvaluationResult.deleteMany({ run: { $in: runs.map((r) => r._id) } }),
    EvaluationRun.deleteMany({ dataset: id }),
    EvaluationBaseline.deleteMany({ dataset: id }),
  ]);
  res.json({ success: true });
};

// ---------- Cases ----------

// GET /cases?datasetId=&queryCategory=&priority=&active=&search=&page=&limit=
export const listCases = async (req: Request, res: Reply<EvaluationCasesResponse>) => {
  const q = validated(req, casesRequest).query;
  const filter: Record<string, unknown> = {};
  if (q.datasetId) filter.dataset = q.datasetId;
  if (q.queryCategory) filter.queryCategory = q.queryCategory.toLowerCase();
  if (q.priority) filter.priority = q.priority;
  if (q.active !== undefined) filter.active = q.active;
  if (q.search) filter.$or = [{ query: { $regex: escapeRegex(q.search), $options: 'i' } }, { caseId: { $regex: escapeRegex(q.search), $options: 'i' } }];
  const [docs, total, categories] = await Promise.all([
    EvaluationCase.find(filter).sort({ createdAt: 1, _id: 1 }).skip((q.page - 1) * q.limit).limit(q.limit).lean(),
    EvaluationCase.countDocuments(filter),
    EvaluationCase.distinct('queryCategory', q.datasetId ? { dataset: q.datasetId } : {}),
  ]);
  res.json({ success: true, cases: await casesJson(docs), categories: (categories as string[]).sort(), page: q.page, limit: q.limit, total, pages: Math.ceil(total / q.limit) });
};

// GET /cases/:id
export const getCase = async (req: Request, res: Reply<EvaluationCaseResponse>) => {
  const { id } = validated(req, caseIdRequest).params;
  const doc = await EvaluationCase.findById(id).lean();
  if (!doc) return fail(res, 404, 'EVALUATION_CASE_NOT_FOUND', 'Test case not found');
  const [json] = await casesJson([doc]);
  res.json({ success: true, case: json });
};

const expectedDocs = (list?: { productId: string; grade: 1 | 2 | 3 }[]) => list?.map((p) => ({ product: new mongoose.Types.ObjectId(p.productId), grade: p.grade }));

// POST /cases
export const createCase = async (req: Request, res: Reply<EvaluationCaseResponse>) => {
  const { datasetId, expectedProducts, ...rest } = validated(req, caseRequest).body;
  const unknown = await unknownProducts((expectedProducts ?? []).map((p) => p.productId));
  if (unknown.length) return fail(res, 400, 'INVALID_EXPECTED_PRODUCTS', `These expected products don’t exist: ${unknown.join(', ')}`, { errors: { expectedProducts: 'Some expected products don’t exist' } });
  // The next readable id, taken atomically.
  const dataset = await EvaluationDataset.findByIdAndUpdate(datasetId, { $inc: { nextCaseNumber: 1 } }, { new: false }).lean();
  if (!dataset) return fail(res, 404, 'EVALUATION_DATASET_NOT_FOUND', 'Dataset not found');
  const doc = await EvaluationCase.create({ dataset: datasetId, caseId: `TC-${String(dataset.nextCaseNumber ?? 1).padStart(3, '0')}`, ...rest, expectedProducts: expectedDocs(expectedProducts) ?? [] });
  const [json] = await casesJson([doc.toObject()]);
  res.status(201).json({ success: true, case: json });
};

// PATCH /cases/:id
export const updateCase = async (req: Request, res: Reply<EvaluationCaseResponse>) => {
  const { params, body } = validated(req, caseUpdateRequest);
  const existing = await EvaluationCase.findById(params.id).lean();
  if (!existing) return fail(res, 404, 'EVALUATION_CASE_NOT_FOUND', 'Test case not found');
  if (body.expectedProducts) {
    const unknown = await unknownProducts(body.expectedProducts.map((p) => p.productId));
    if (unknown.length) return fail(res, 400, 'INVALID_EXPECTED_PRODUCTS', `These expected products don’t exist: ${unknown.join(', ')}`, { errors: { expectedProducts: 'Some expected products don’t exist' } });
  }
  const { expectedProducts, ...rest } = body;
  const next = { ...rest, ...(expectedProducts && { expectedProducts: expectedDocs(expectedProducts) }) };
  // After the change the case must still say what a good answer is.
  const merged = { ...existing, ...next } as { expectedProducts?: unknown[]; expectedCategories?: unknown[]; expectedAttributes?: unknown[]; maxPrice?: number | null };
  if (!(merged.expectedProducts?.length || merged.expectedCategories?.length || merged.expectedAttributes?.length || (merged.maxPrice ?? null) !== null)) {
    return fail(res, 400, 'VALIDATION_ERROR', 'A test case needs expected products, or expected categories, attributes or a price cap', { errors: { expectedProducts: 'Add expected products or criteria' } });
  }
  const doc = await EvaluationCase.findByIdAndUpdate(params.id, { $set: next }, { new: true, runValidators: true }).lean();
  const [json] = await casesJson([doc!]);
  res.json({ success: true, case: json });
};

// DELETE /cases/:id   Past results keep their copy of the query and expectations.
export const deleteCase = async (req: Request, res: Response) => {
  const { id } = validated(req, caseIdRequest).params;
  const doc = await EvaluationCase.findByIdAndDelete(id);
  if (!doc) return fail(res, 404, 'EVALUATION_CASE_NOT_FOUND', 'Test case not found');
  res.json({ success: true });
};

// ---------- Runs ----------

// POST /run   { datasetId, strategies, selection, k?, useHints?, label? }   Queued: 202, the page polls GET /runs/:runId.
export const startRun = async (req: Request, res: Reply<EvaluationRunResponse>) => {
  const body = validated(req, runRequest).body;
  try {
    const run = await createRun(body, userIdOf(req));
    audit(req, {
      action: 'search_evaluation.run',
      category: 'business',
      description: `Search evaluation queued: ${body.strategies.join(', ')} on ${run.cases.length} case(s)`,
      resourceType: 'evaluation_run',
      resourceId: String(run._id),
      metadata: { strategies: body.strategies, selection: body.selection.type, cases: run.cases.length },
    });
    const [json] = await runsJson([run.toObject()]);
    res.status(202).json({ success: true, run: json });
  } catch (err) {
    if (err instanceof EvaluationError) return fail(res, err.status, err.code, err.message);
    throw err;
  }
};

// POST /run/:runId/cancel
export const cancelEvaluationRun = async (req: Request, res: Reply<EvaluationRunResponse>) => {
  const { runId } = validated(req, runIdRequest).params;
  const run = await cancelRun(runId);
  if (!run) return fail(res, 404, 'EVALUATION_RUN_NOT_FOUND', 'Evaluation run not found');
  const [json] = await runsJson([run.toObject()]);
  res.json({ success: true, run: json });
};

// GET /runs?datasetId=&status=&page=&limit=
export const listRuns = async (req: Request, res: Reply<EvaluationRunsResponse>) => {
  const q = validated(req, runsRequest).query;
  const filter: Record<string, unknown> = {};
  if (q.datasetId) filter.dataset = q.datasetId;
  if (q.status) filter.status = q.status;
  const [docs, total] = await Promise.all([
    EvaluationRun.find(filter).sort({ createdAt: -1 }).skip((q.page - 1) * q.limit).limit(q.limit).select('-cases').lean(),
    EvaluationRun.countDocuments(filter),
  ]);
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, runs: await runsJson(docs), page: q.page, limit: q.limit, total, pages: Math.ceil(total / q.limit) });
};

// GET /runs/:runId   Polled while a run goes on.
export const getRun = async (req: Request, res: Reply<EvaluationRunResponse>) => {
  const { runId } = validated(req, runIdRequest).params;
  const doc = await EvaluationRun.findById(runId).lean();
  if (!doc) return fail(res, 404, 'EVALUATION_RUN_NOT_FOUND', 'Evaluation run not found');
  const [json] = await runsJson([doc]);
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, run: json });
};

// GET /results/:runId?strategy=&passed=&page=&limit=
export const getResults = async (req: Request, res: Reply<EvaluationResultsResponse>) => {
  const { params, query } = validated(req, resultsRequest);
  if (!(await EvaluationRun.exists({ _id: params.runId }))) return fail(res, 404, 'EVALUATION_RUN_NOT_FOUND', 'Evaluation run not found');
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, ...(await runResults(params.runId, query)) });
};

// ---------- Baselines, comparison, overview ----------

// POST /baselines   { runId, strategy, label?, force? }
export const createBaseline = async (req: Request, res: Reply<EvaluationBaselineResponse>) => {
  const body = validated(req, baselineRequest).body;
  const outcome = await saveBaseline(body, userIdOf(req));
  if (!outcome.ok) {
    if (outcome.why === 'run_not_found') return fail(res, 404, 'EVALUATION_RUN_NOT_FOUND', 'Evaluation run not found');
    if (outcome.why === 'not_finished') return fail(res, 409, 'EVALUATION_RUN_NOT_FINISHED', 'Only a completed run with that strategy can be a baseline.');
    const pct = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${(n * 100).toFixed(1)}%`);
    return fail(res, 409, 'BASELINE_WORSE', `This run scores ${pct(outcome.candidate)} against the current baseline’s ${pct(outcome.current)}. Confirm to replace it anyway.`);
  }
  audit(req, {
    action: 'search_evaluation.baseline',
    category: 'business',
    description: `Search evaluation baseline saved (${body.strategy})${body.force ? ', replacing a better one' : ''}`,
    resourceType: 'evaluation_run',
    resourceId: body.runId,
    metadata: { strategy: body.strategy, force: Boolean(body.force) },
  });
  res.status(201).json({ success: true, baseline: baselineJson(outcome.baseline) });
};

// GET /compare?runId=&againstRunId=
export const compareRuns = async (req: Request, res: Reply<EvaluationCompareResponse>) => {
  const { runId, againstRunId } = validated(req, compareRequest).query;
  const result = await compareRun(runId, againstRunId);
  if (!result || 'notFound' in result) return fail(res, 404, 'EVALUATION_RUN_NOT_FOUND', 'Evaluation run not found');
  res.json({ success: true, ...result });
};

// GET /overview?datasetId=
export const getOverview = async (req: Request, res: Reply<EvaluationOverviewResponse>) => {
  const { datasetId } = validated(req, overviewRequest).query;
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, ...(await evaluationOverview(datasetId)) });
};

/** Writes refused when the suite is off; reading stays possible. */
export const requireEvaluationEnabled = (_req: Request, res: Response, next: () => void) => {
  if (!assistantEvaluationConfig().enabled) return disabled(res);
  next();
};
