// Customer–seller chat (/api/v1/chat). The server knows who is asking from the access token, and only ever shows
// the conversations that account is in. Messages usually go over the live connection (context/ChatContext.tsx);
// these calls are the same things without it.
import type {
  ChatUnreadCountResponse,
  ConversationListResponse,
  ConversationQuery,
  ConversationResponse,
  MessageListResponse,
  MessageQuery,
  ReadConversationResponse,
  SendMessageBody,
  SendMessageResponse,
  StartConversationBody,
  StartConversationResponse,
} from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

const one = (id: string) => `/chat/conversations/${encodeURIComponent(id)}`;

export const chatApi = {
  list: (query: ConversationQuery = {}) => request<ConversationListResponse>(`/chat/conversations${toQuery(query)}`),
  start: (body: StartConversationBody) => send<StartConversationResponse>('POST', '/chat/conversations', body),
  get: (id: string) => request<ConversationResponse>(one(id)),
  messages: (id: string, query: MessageQuery = {}) => request<MessageListResponse>(`${one(id)}/messages${toQuery(query)}`),
  send: (id: string, body: SendMessageBody) => send<SendMessageResponse>('POST', `${one(id)}/messages`, body),
  read: (id: string) => send<ReadConversationResponse>('PATCH', `${one(id)}/read`),
  close: (id: string) => send<ConversationResponse>('PATCH', `${one(id)}/close`),
  unread: () => request<ChatUnreadCountResponse>('/chat/unread-count'),
};
