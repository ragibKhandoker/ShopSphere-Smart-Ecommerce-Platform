// Admin Messages (docs/ADMIN_MESSAGES.md): admins write and send them under /api/v1/admin/messages (the server checks
// the role on every call); a recipient opens their own copy under /api/v1/messages/:id.
import type {
  AdminMessageActionResponse,
  AdminMessageListResponse,
  AdminMessageResponse,
  AdminMessageStatusFilter,
  ApiMessage,
  DeliveryChannel,
  DeliveryStatus,
  MessageDeliveryListResponse,
  MessageUserSearchResponse,
  PreviewRecipientsRequest,
  ReadMessageResponse,
  ReceivedMessageResponse,
  RecipientPreviewResponse,
  RetryFailedResponse,
  SaveMessageRequest,
} from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

const enc = encodeURIComponent;

export interface MessageListQuery {
  status?: AdminMessageStatusFilter;
  q?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}

export interface DeliveryQuery {
  channel?: DeliveryChannel;
  status?: DeliveryStatus;
  page?: number;
  limit?: number;
}

export const adminMessageApi = {
  list: (query: MessageListQuery = {}) => request<AdminMessageListResponse>(`/admin/messages${toQuery(query)}`),
  get: (id: string) => request<AdminMessageResponse>(`/admin/messages/${enc(id)}`),
  create: (body: SaveMessageRequest) => send<AdminMessageActionResponse>('POST', '/admin/messages', body),
  update: (id: string, body: SaveMessageRequest) => send<AdminMessageActionResponse>('PATCH', `/admin/messages/${enc(id)}`, body),
  remove: (id: string) => send<ApiMessage>('DELETE', `/admin/messages/${enc(id)}`),
  preview: (body: PreviewRecipientsRequest) => send<RecipientPreviewResponse>('POST', '/admin/messages/preview-recipients', body),
  searchUsers: (q: string) => request<MessageUserSearchResponse>(`/admin/messages/recipients${toQuery({ q })}`),
  /** Sending runs in the background on the server; `confirm` says the admin saw the summary. */
  sendNow: (id: string) => send<AdminMessageActionResponse>('POST', `/admin/messages/${enc(id)}/send`, { confirm: true }),
  schedule: (id: string, scheduledAt: string) => send<AdminMessageActionResponse>('POST', `/admin/messages/${enc(id)}/schedule`, { confirm: true, scheduledAt }),
  cancel: (id: string) => send<AdminMessageActionResponse>('POST', `/admin/messages/${enc(id)}/cancel`),
  retryFailed: (id: string) => send<RetryFailedResponse>('POST', `/admin/messages/${enc(id)}/retry-failed`),
  deliveries: (id: string, query: DeliveryQuery = {}) => request<MessageDeliveryListResponse>(`/admin/messages/${enc(id)}/deliveries${toQuery(query)}`),
};

export const messageApi = {
  get: (id: string) => request<ReceivedMessageResponse>(`/messages/${enc(id)}`),
  markRead: (id: string) => send<ReadMessageResponse>('PATCH', `/messages/${enc(id)}/read`),
};
