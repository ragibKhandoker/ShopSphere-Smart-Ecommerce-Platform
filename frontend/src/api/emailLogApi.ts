// The email log (/api/v1/admin/email-logs): admins only, the server checks it on every call. It shows how
// each email's delivery went and can send a failed one again, to its own recipient only.
import type { EmailLogListResponse, EmailLogQuery, EmailLogResponse, EmailLogStatsResponse, RetryEmailResponse } from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

export const emailLogApi = {
  list: (query: EmailLogQuery) => request<EmailLogListResponse>(`/admin/email-logs${toQuery(query)}`),
  stats: () => request<EmailLogStatsResponse>('/admin/email-logs/statistics'),
  get: (id: string) => request<EmailLogResponse>(`/admin/email-logs/${encodeURIComponent(id)}`),
  retry: (id: string) => send<RetryEmailResponse>('POST', `/admin/email-logs/${encodeURIComponent(id)}/retry`),
};
