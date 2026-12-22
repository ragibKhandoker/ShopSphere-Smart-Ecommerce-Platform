// The audit log (/api/v1/audit-logs). Read only: records are written by the server. Admins read every record;
// my-activity is the signed-in account's own, the server takes whose from the session.
import type { AuditLogQuery, AuditLogResponse, AuditLogsResponse, MyActivityQuery, MyActivityResponse, UserAuditLogsResponse } from '@shopsphere/shared';
import { request, toQuery } from './client.ts';

export const auditLogApi = {
  list: (query: AuditLogQuery) => request<AuditLogsResponse>(`/audit-logs${toQuery(query)}`),
  securityEvents: (query: AuditLogQuery) => request<AuditLogsResponse>(`/audit-logs/security-events${toQuery(query)}`),
  forUser: (userId: string, query: AuditLogQuery) => request<UserAuditLogsResponse>(`/audit-logs/user/${encodeURIComponent(userId)}${toQuery(query)}`),
  get: (id: string) => request<AuditLogResponse>(`/audit-logs/${encodeURIComponent(id)}`),
  myActivity: (query: MyActivityQuery) => request<MyActivityResponse>(`/audit-logs/my-activity${toQuery(query)}`),
};
