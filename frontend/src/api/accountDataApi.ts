// The signed-in account's data and closing it (/api/v1/account; docs/ACCOUNT_DATA.md). Every call works on
// the account of the session: no id of an account is ever sent.
import type {
  AdminDeletionListResponse,
  AdminDeletionQuery,
  AdminDeletionResponse,
  AdminDeletionRetryResponse,
  AdminDeletionStatsResponse,
  CancelClosureRequest,
  CancelClosureResponse,
  ClosureCheckResponse,
  ClosureCodeResponse,
  ClosureRequest,
  ClosureRequestResponse,
  ClosureStatusResponse,
  DataExportFormat,
  DataExportHistoryResponse,
  DataExportRequest,
  DataExportResponse,
  DataExportStatusResponse,
} from '@shopsphere/shared';
import { request, requestFile, send, toQuery } from './client.ts';

export const accountDataApi = {
  requestExport: (format: DataExportFormat) => send<DataExportResponse>('POST', '/account/data-export', { format } satisfies DataExportRequest),
  exportStatus: () => request<DataExportStatusResponse>('/account/data-export/status'),
  exportHistory: () => request<DataExportHistoryResponse>('/account/data-export/history'),
  /** Fetched with the session, then saved by the browser: the file has no address of its own. */
  downloadExport: (exportId: string) => requestFile(`/account/data-export/download/${encodeURIComponent(exportId)}`),

  closureCheck: () => request<ClosureCheckResponse>('/account/closure/dependencies'),
  sendClosureCode: () => send<ClosureCodeResponse>('POST', '/account/closure/code'),
  requestClosure: (data: ClosureRequest) => send<ClosureRequestResponse>('POST', '/account/closure/request', data),
  closureStatus: () => request<ClosureStatusResponse>('/account/closure/status'),
  /** Not signed in: from the page a refused sign-in leads to. */
  cancelClosure: (restoreToken: string) =>
    send<CancelClosureResponse>('POST', '/account/closure/cancel', { restoreToken } satisfies CancelClosureRequest),
};

// Admins only; the server checks it on every call.
export const accountDeletionAdminApi = {
  list: (query: AdminDeletionQuery) => request<AdminDeletionListResponse>(`/admin/account-deletions${toQuery(query)}`),
  stats: () => request<AdminDeletionStatsResponse>('/admin/account-deletions/stats'),
  get: (id: string) => request<AdminDeletionResponse>(`/admin/account-deletions/${encodeURIComponent(id)}`),
  retry: (id: string) => send<AdminDeletionRetryResponse>('POST', `/admin/account-deletions/${encodeURIComponent(id)}/retry`),
};

/** Hands a downloaded file to the browser's "save" without keeping it in memory afterwards. */
export const saveFile = (blob: Blob, fileName: string) => {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
};
