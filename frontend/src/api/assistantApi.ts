// The shopping assistant (docs/AI_TOOL_BASED_ANSWERS.md). Signed-in calls carry the access token, so the backend
// knows whose orders it may read; guests keep the token of their conversation instead.
import type {
  ApiMessage,
  AssistantAnalyticsResponse,
  AssistantConversationListResponse,
  AssistantConversationResponse,
  AssistantMessageRequest,
  AssistantMessageResponse,
  AssistantStatusResponse,
  PageOptions,
} from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

export const assistantApi = {
  status: () => request<AssistantStatusResponse>('/assistant/status'),
  send: (body: AssistantMessageRequest) => send<AssistantMessageResponse>('POST', '/assistant/messages', body),
  conversations: (query: PageOptions = {}) => request<AssistantConversationListResponse>(`/assistant/conversations${toQuery(query)}`),
  conversation: (id: string, query: { before?: string; limit?: number; guestToken?: string } = {}) =>
    request<AssistantConversationResponse>(`/assistant/conversations/${id}${toQuery(query)}`),
  remove: (id: string, guestToken?: string) => send<ApiMessage>('DELETE', `/assistant/conversations/${id}`, guestToken ? { guestToken } : {}),
};

export const adminAssistantApi = {
  analytics: (days: 7 | 30 | 90) => request<AssistantAnalyticsResponse>(`/admin/assistant/analytics${toQuery({ days })}`),
};
