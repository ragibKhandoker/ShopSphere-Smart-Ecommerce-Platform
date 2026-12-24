// "Flagged by System" (docs/FLAGGED_CHATS.md): admins with an access level only. The server checks and records every
// request; what is hidden here is never what protects a conversation.
import type {
  ChatAccessLevel,
  ChatAccessPurpose,
  ChatFlagAccessResponse,
  ChatFlagAdminsResponse,
  ChatFlagAnalyticsResponse,
  ChatFlagAssigneesResponse,
  ChatFlagAuditCheckResponse,
  ChatFlagAuditQuery,
  ChatFlagAuditResponse,
  ChatFlagConversationResponse,
  ChatFlagExportResponse,
  ChatFlagListResponse,
  ChatFlagQuery,
  ChatFlagResponse,
  ChatFlagRevealResponse,
  ChatFlagSearchResponse,
  ChatFlagSettings,
  ChatFlagSettingsResponse,
  ChatFlagTeam,
} from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

const BASE = '/admin/flagged-chats';
const one = (id: string) => `${BASE}/${encodeURIComponent(id)}`;

export const flaggedChatApi = {
  access: () => request<ChatFlagAccessResponse>(`${BASE}/access`),
  list: (query: ChatFlagQuery, signal?: AbortSignal) => request<ChatFlagListResponse>(`${BASE}${toQuery(query)}`, { signal }),
  analytics: (days: number, signal?: AbortSignal) => request<ChatFlagAnalyticsResponse>(`${BASE}/analytics${toQuery({ days })}`, { signal }),

  get: (id: string, signal?: AbortSignal) => request<ChatFlagResponse>(one(id), { signal }),
  conversation: (id: string, purpose: ChatAccessPurpose, page: number) => request<ChatFlagConversationResponse>(`${one(id)}/conversation${toQuery({ purpose, page })}`),
  searchConversation: (id: string, text: string, purpose: ChatAccessPurpose) => send<ChatFlagSearchResponse>('POST', `${one(id)}/conversation/search`, { text, purpose }),
  reveal: (id: string, messageId: string, purpose: ChatAccessPurpose) => send<ChatFlagRevealResponse>('POST', `${one(id)}/messages/${encodeURIComponent(messageId)}/reveal`, { purpose }),
  export: (id: string, reason: string) => send<ChatFlagExportResponse>('POST', `${one(id)}/export`, { reason }),
  assignees: (id: string) => request<ChatFlagAssigneesResponse>(`${one(id)}/assignees`),

  startReview: (id: string, reason: string) => send<ChatFlagResponse>('PATCH', `${one(id)}/status`, { status: 'under_review', reason }),
  assign: (id: string, assignedTo: string | null, reason: string) => send<ChatFlagResponse>('PATCH', `${one(id)}/assign`, { assignedTo, reason }),
  addNote: (id: string, text: string) => send<ChatFlagResponse>('POST', `${one(id)}/notes`, { text }),
  escalate: (id: string, team: ChatFlagTeam, reason: string) => send<ChatFlagResponse>('POST', `${one(id)}/escalate`, { team, reason }),
  resolve: (id: string, summary: string) => send<ChatFlagResponse>('POST', `${one(id)}/resolve`, { summary }),
  dismiss: (id: string, reason: string) => send<ChatFlagResponse>('POST', `${one(id)}/dismiss`, { reason }),

  // Super admins
  flagAuditLog: (id: string, page: number, signal?: AbortSignal) => request<ChatFlagAuditResponse>(`${one(id)}/audit-logs${toQuery({ page })}`, { signal }),
  auditLog: (query: ChatFlagAuditQuery, signal?: AbortSignal) => request<ChatFlagAuditResponse>(`${BASE}/audit-logs${toQuery(query)}`, { signal }),
  verifyAuditLog: () => send<ChatFlagAuditCheckResponse>('POST', `${BASE}/audit-logs/verify`, {}),
  settings: (signal?: AbortSignal) => request<ChatFlagSettingsResponse>(`${BASE}/settings`, { signal }),
  saveSettings: (settings: ChatFlagSettings) => send<ChatFlagSettingsResponse>('PUT', `${BASE}/settings`, settings),
  admins: (signal?: AbortSignal) => request<ChatFlagAdminsResponse>(`${BASE}/admins`, { signal }),
  setAccess: (adminId: string, level: ChatAccessLevel | null) => send<ChatFlagAdminsResponse>('PUT', `${BASE}/admins/${encodeURIComponent(adminId)}/access`, { level }),
};
