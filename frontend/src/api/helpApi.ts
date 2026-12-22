// The Help Center (docs/AI_TOOL_BASED_ANSWERS.md): published articles for everyone, and the admins' editor.
import type {
  AdminHelpArticleListResponse,
  AdminHelpArticleQuery,
  AdminHelpArticleResponse,
  ApiMessage,
  HelpArticleListResponse,
  HelpArticleQuery,
  HelpArticleResponse,
  SaveHelpArticleRequest,
} from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

export const helpApi = {
  list: (query: HelpArticleQuery = {}) => request<HelpArticleListResponse>(`/help/articles${toQuery(query)}`),
  article: (slug: string) => request<HelpArticleResponse>(`/help/articles/${encodeURIComponent(slug)}`),
};

export const adminHelpApi = {
  list: (query: AdminHelpArticleQuery = {}) => request<AdminHelpArticleListResponse>(`/admin/help-articles${toQuery(query)}`),
  get: (id: string) => request<AdminHelpArticleResponse>(`/admin/help-articles/${id}`),
  create: (body: SaveHelpArticleRequest) => send<AdminHelpArticleResponse>('POST', '/admin/help-articles', body),
  update: (id: string, body: Partial<SaveHelpArticleRequest>) => send<AdminHelpArticleResponse>('PATCH', `/admin/help-articles/${id}`, body),
  remove: (id: string) => send<ApiMessage>('DELETE', `/admin/help-articles/${id}`),
};
