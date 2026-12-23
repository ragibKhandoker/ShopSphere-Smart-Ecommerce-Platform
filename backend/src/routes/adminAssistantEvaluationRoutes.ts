import { Router } from 'express';
import {
  cancelEvaluationRun,
  compareRuns,
  createBaseline,
  createCase,
  createDataset,
  deleteCase,
  deleteDataset,
  getCase,
  getOverview,
  getResults,
  getRun,
  listCases,
  listDatasets,
  listRuns,
  requireEvaluationEnabled,
  startRun,
  updateCase,
  updateDataset,
} from '../controllers/assistantEvaluationController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { evaluationWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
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

// Admin: the Smart search evaluation suite (docs/ASSISTANT_EVALUATION.md), at /api/v1/admin/assistant-evaluation.
const router = Router();

router.use(authMiddleware, authorize('admin'));

const write = [evaluationWriteLimiter, requireEvaluationEnabled];

router.get('/overview', validateRequest(overviewRequest), getOverview);

router.get('/datasets', listDatasets);
router.post('/datasets', ...write, validateRequest(datasetRequest), createDataset);
router.patch('/datasets/:id', ...write, validateRequest(datasetUpdateRequest), updateDataset);
router.delete('/datasets/:id', ...write, validateRequest(datasetIdRequest), deleteDataset);

router.get('/cases', validateRequest(casesRequest), listCases);
router.post('/cases', ...write, validateRequest(caseRequest), createCase);
router.get('/cases/:id', validateRequest(caseIdRequest), getCase);
router.patch('/cases/:id', ...write, validateRequest(caseUpdateRequest), updateCase);
router.delete('/cases/:id', ...write, validateRequest(caseIdRequest), deleteCase);

router.post('/run', ...write, validateRequest(runRequest), startRun);
router.post('/run/:runId/cancel', evaluationWriteLimiter, validateRequest(runIdRequest), cancelEvaluationRun);
router.get('/runs', validateRequest(runsRequest), listRuns);
router.get('/runs/:runId', validateRequest(runIdRequest), getRun);
router.get('/results/:runId', validateRequest(resultsRequest), getResults);

router.post('/baselines', ...write, validateRequest(baselineRequest), createBaseline);
router.get('/compare', validateRequest(compareRequest), compareRuns);

export default router;
