import type { EvaluationBaselineRequest, EvaluationCaseRequest, EvaluationDatasetRequest, EvaluationRunRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { EVALUATION_PRIORITIES } from '../models/EvaluationCase.ts';
import { RUN_STATUSES, STRATEGIES } from '../models/EvaluationRun.ts';
import { idInUrl, objectId, optionalInUrl, paging, searchText } from './commonValidator.ts';

// /api/v1/admin/assistant-evaluation (docs/ASSISTANT_EVALUATION.md). Strict: a field the API doesn't know is refused.

const clean = (v: string) => v.replace(/[\p{Cc}\s]+/gu, ' ').trim();
const label = (name: string, max: number) => z.string(`${name} must be a text`).overwrite(clean).max(max, `${name} can be at most ${max} characters`);
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const boolInUrl = (name: string) =>
  optionalInUrl(z.enum(['true', 'false'], `${name} must be true or false`).transform((v) => v === 'true').optional());

// ---------- Datasets ----------

export const datasetRequest = {
  body: z.strictObject({
    name: label('name', 80).min(2, 'name must be at least 2 characters'),
    description: label('description', 500).optional(),
  }) satisfies z.ZodType<EvaluationDatasetRequest>,
};
export const datasetUpdateRequest = {
  params: z.object({ id: idInUrl('Dataset not found', 'EVALUATION_DATASET_NOT_FOUND', 404) }),
  body: z
    .strictObject({ name: label('name', 80).min(2, 'name must be at least 2 characters').optional(), description: label('description', 500).optional() })
    .refine((b) => Object.keys(b).length > 0, 'Send something to change'),
};
export const datasetIdRequest = { params: z.object({ id: idInUrl('Dataset not found', 'EVALUATION_DATASET_NOT_FOUND', 404) }) };

// ---------- Cases ----------

const caseFields = {
  query: label('query', 200).min(2, 'query must be at least 2 characters'),
  queryCategory: label('queryCategory', 40).transform((v) => v.toLowerCase() || 'general').optional(),
  expectedProducts: z
    .array(
      z.strictObject({
        productId: objectId('productId must be a product id'),
        grade: z.union([z.literal(1), z.literal(2), z.literal(3)], 'grade must be 1, 2 or 3'),
      }),
      'expectedProducts must be a list',
    )
    .max(50, 'At most 50 expected products')
    .refine((list) => new Set(list.map((p) => p.productId)).size === list.length, 'A product is listed twice')
    .optional(),
  expectedCategories: z.array(z.string().trim().toLowerCase().regex(SLUG_RE, 'expectedCategories must be category slugs'), 'expectedCategories must be a list').max(20, 'At most 20 categories').optional(),
  expectedAttributes: z.array(label('attribute', 60).min(2, 'An attribute must be at least 2 characters'), 'expectedAttributes must be a list').max(20, 'At most 20 attributes').optional(),
  expectedIntent: label('expectedIntent', 300).optional(),
  maxPrice: z.number('maxPrice must be a number').min(0, 'maxPrice must be 0 or more').max(100_000_000, 'maxPrice is too high').nullable().optional(),
  minRelevance: z.number('minRelevance must be a number').min(0, 'minRelevance must be from 0 to 1').max(1, 'minRelevance must be from 0 to 1').optional(),
  judgeByMetadata: z.boolean('judgeByMetadata must be true or false').optional(),
  priority: z.enum(EVALUATION_PRIORITIES, 'priority must be high, medium or low').optional(),
  active: z.boolean('active must be true or false').optional(),
};

/** A case must say what a good answer is: expected products, or categories / attributes / a price cap to check. */
const saysSomething = (b: { expectedProducts?: unknown[]; expectedCategories?: unknown[]; expectedAttributes?: unknown[]; maxPrice?: number | null }) =>
  Boolean(b.expectedProducts?.length || b.expectedCategories?.length || b.expectedAttributes?.length || (b.maxPrice !== undefined && b.maxPrice !== null));
const EXPECTATION = { message: 'Add expected products, or expected categories, attributes or a price cap to judge the results by', path: ['expectedProducts'] };

export const caseRequest = {
  body: z.strictObject({ datasetId: objectId('datasetId must be a dataset id'), ...caseFields }).refine(saysSomething, EXPECTATION) satisfies z.ZodType<EvaluationCaseRequest>,
};
export const caseUpdateRequest = {
  params: z.object({ id: idInUrl('Test case not found', 'EVALUATION_CASE_NOT_FOUND', 404) }),
  body: z
    .strictObject({ ...caseFields, query: caseFields.query.optional() })
    .refine((b) => Object.keys(b).length > 0, 'Send something to change'),
};
export const caseIdRequest = { params: z.object({ id: idInUrl('Test case not found', 'EVALUATION_CASE_NOT_FOUND', 404) }) };
export const casesRequest = {
  query: z.strictObject({
    datasetId: optionalInUrl(objectId('datasetId must be a dataset id').optional()),
    queryCategory: optionalInUrl(label('queryCategory', 40).optional()),
    priority: optionalInUrl(z.enum(EVALUATION_PRIORITIES, 'priority must be high, medium or low').optional()),
    active: boolInUrl('active'),
    search: searchText,
    ...paging(20, 100),
  }),
};

// ---------- Runs ----------

const selection = z.discriminatedUnion(
  'type',
  [
    z.strictObject({ type: z.literal('all') }),
    z.strictObject({ type: z.literal('cases'), caseIds: z.array(objectId('caseIds must be test case ids'), 'caseIds must be a list').min(1, 'Choose at least one case').max(5000, 'Too many cases') }),
    z.strictObject({ type: z.literal('category'), queryCategory: label('queryCategory', 40).min(1, 'Choose a category') }),
    z.strictObject({ type: z.literal('priority'), priority: z.enum(EVALUATION_PRIORITIES, 'priority must be high, medium or low') }),
  ],
  'selection must be { type: all | cases | category | priority }',
);

export const runRequest = {
  body: z.strictObject({
    datasetId: objectId('datasetId must be a dataset id'),
    strategies: z.array(z.enum(STRATEGIES, 'strategies must be semantic, keyword or hybrid'), 'strategies must be a list').min(1, 'Choose at least one strategy').max(3, 'At most 3 strategies'),
    selection,
    k: z.number('k must be a number').int('k must be a whole number').min(1, 'k must be from 1 to 10').max(10, 'k must be from 1 to 10').optional(),
    useHints: z.boolean('useHints must be true or false').optional(),
    label: label('label', 80).optional(),
  }) satisfies z.ZodType<EvaluationRunRequest>,
};
export const runIdRequest = { params: z.object({ runId: idInUrl('Evaluation run not found', 'EVALUATION_RUN_NOT_FOUND', 404) }) };
export const runsRequest = {
  query: z.strictObject({
    datasetId: optionalInUrl(objectId('datasetId must be a dataset id').optional()),
    status: optionalInUrl(z.enum(RUN_STATUSES, `status must be one of: ${RUN_STATUSES.join(', ')}`).optional()),
    ...paging(10, 50),
  }),
};
export const resultsRequest = {
  params: z.object({ runId: idInUrl('Evaluation run not found', 'EVALUATION_RUN_NOT_FOUND', 404) }),
  query: z.strictObject({
    strategy: optionalInUrl(z.enum(STRATEGIES, 'strategy must be semantic, keyword or hybrid').optional()),
    passed: boolInUrl('passed'),
    ...paging(20, 100),
  }),
};

// ---------- Baselines, comparison, overview ----------

export const baselineRequest = {
  body: z.strictObject({
    runId: objectId('runId must be a run id'),
    strategy: z.enum(STRATEGIES, 'strategy must be semantic, keyword or hybrid'),
    label: label('label', 80).optional(),
    force: z.boolean('force must be true or false').optional(),
  }) satisfies z.ZodType<EvaluationBaselineRequest>,
};
export const compareRequest = {
  query: z.strictObject({
    runId: objectId('runId must be a run id'),
    againstRunId: optionalInUrl(objectId('againstRunId must be a run id').optional()),
  }),
};
export const overviewRequest = { query: z.strictObject({ datasetId: optionalInUrl(objectId('datasetId must be a dataset id').optional()) }) };

