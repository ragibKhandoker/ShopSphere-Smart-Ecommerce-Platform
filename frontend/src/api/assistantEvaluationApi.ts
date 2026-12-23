// Admin > Search evaluation (docs/ASSISTANT_EVALUATION.md): test cases for Smart search, background runs against the
// real search service, results, baselines and comparisons. Admins only.
import type {
  ApiOk,
  EvaluationBaselineRequest,
  EvaluationBaselineResponse,
  EvaluationCaseQuery,
  EvaluationCaseRequest,
  EvaluationCaseResponse,
  EvaluationCasesResponse,
  EvaluationCaseUpdate,
  EvaluationCompareResponse,
  EvaluationDatasetRequest,
  EvaluationDatasetResponse,
  EvaluationDatasetsResponse,
  EvaluationOverviewResponse,
  EvaluationResultsQuery,
  EvaluationResultsResponse,
  EvaluationRunQuery,
  EvaluationRunRequest,
  EvaluationRunResponse,
  EvaluationRunsResponse,
} from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

const BASE = '/admin/assistant-evaluation';

export const evaluationApi = {
  overview: (datasetId?: string, signal?: AbortSignal) => request<EvaluationOverviewResponse>(`${BASE}/overview${toQuery({ datasetId })}`, { signal }),

  datasets: () => request<EvaluationDatasetsResponse>(`${BASE}/datasets`),
  createDataset: (body: EvaluationDatasetRequest) => send<EvaluationDatasetResponse>('POST', `${BASE}/datasets`, body),
  updateDataset: (id: string, body: Partial<EvaluationDatasetRequest>) => send<EvaluationDatasetResponse>('PATCH', `${BASE}/datasets/${encodeURIComponent(id)}`, body),
  deleteDataset: (id: string) => send<ApiOk>('DELETE', `${BASE}/datasets/${encodeURIComponent(id)}`),

  cases: (query: EvaluationCaseQuery, signal?: AbortSignal) =>
    request<EvaluationCasesResponse>(`${BASE}/cases${toQuery({ ...query, active: query.active === undefined ? undefined : String(query.active) })}`, { signal }),
  createCase: (body: EvaluationCaseRequest) => send<EvaluationCaseResponse>('POST', `${BASE}/cases`, body),
  updateCase: (id: string, body: EvaluationCaseUpdate) => send<EvaluationCaseResponse>('PATCH', `${BASE}/cases/${encodeURIComponent(id)}`, body),
  deleteCase: (id: string) => send<ApiOk>('DELETE', `${BASE}/cases/${encodeURIComponent(id)}`),

  run: (body: EvaluationRunRequest) => send<EvaluationRunResponse>('POST', `${BASE}/run`, body),
  cancel: (runId: string) => send<EvaluationRunResponse>('POST', `${BASE}/run/${encodeURIComponent(runId)}/cancel`),
  runs: (query: EvaluationRunQuery, signal?: AbortSignal) => request<EvaluationRunsResponse>(`${BASE}/runs${toQuery(query)}`, { signal }),
  getRun: (runId: string, signal?: AbortSignal) => request<EvaluationRunResponse>(`${BASE}/runs/${encodeURIComponent(runId)}`, { signal }),
  results: (runId: string, query: EvaluationResultsQuery, signal?: AbortSignal) =>
    request<EvaluationResultsResponse>(`${BASE}/results/${encodeURIComponent(runId)}${toQuery({ ...query, passed: query.passed === undefined ? undefined : String(query.passed) })}`, { signal }),

  saveBaseline: (body: EvaluationBaselineRequest) => send<EvaluationBaselineResponse>('POST', `${BASE}/baselines`, body),
  compare: (runId: string, againstRunId?: string, signal?: AbortSignal) => request<EvaluationCompareResponse>(`${BASE}/compare${toQuery({ runId, againstRunId })}`, { signal }),
};
