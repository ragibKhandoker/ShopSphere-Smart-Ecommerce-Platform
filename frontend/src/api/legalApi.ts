// Legal pages, agreeing to them, and the shop's business details (docs/LEGAL_PAGES.md).
import type {
  AcceptPolicyResponse,
  AdminLegalPageListResponse,
  AdminLegalPageResponse,
  ApiMessage,
  BusinessInfo,
  BusinessInfoResponse,
  LegalPageListResponse,
  LegalPageResponse,
  LegalPageVersionResponse,
  LegalPageVersionsResponse,
  PendingAcceptanceResponse,
  PreviewLegalPageRequest,
  PreviewLegalPageResponse,
  PublicBusinessInfoResponse,
  PublishLegalPageRequest,
  SaveLegalPageRequest,
  UpdateLegalPageRequest,
} from '@shopsphere/shared';
import { request, send } from './client.ts';

export const legalApi = {
  list: () => request<LegalPageListResponse>('/legal-pages'),
  page: (slug: string) => request<LegalPageResponse>(`/legal-pages/${encodeURIComponent(slug)}`),
  pending: () => request<PendingAcceptanceResponse>('/legal-pages/pending-acceptance'),
  accept: (slug: string, version: number) => send<AcceptPolicyResponse>('POST', `/legal-pages/${encodeURIComponent(slug)}/accept`, { version }),
  businessInfo: () => request<PublicBusinessInfoResponse>('/business-info'),
};

export const adminLegalApi = {
  list: () => request<AdminLegalPageListResponse>('/admin/legal-pages'),
  get: (id: string) => request<AdminLegalPageResponse>(`/admin/legal-pages/${id}`),
  create: (body: SaveLegalPageRequest) => send<AdminLegalPageResponse>('POST', '/admin/legal-pages', body),
  update: (id: string, body: UpdateLegalPageRequest) => send<AdminLegalPageResponse>('PATCH', `/admin/legal-pages/${id}`, body),
  preview: (body: PreviewLegalPageRequest) => send<PreviewLegalPageResponse>('POST', '/admin/legal-pages/preview', body),
  publish: (id: string, body: PublishLegalPageRequest) => send<AdminLegalPageResponse>('POST', `/admin/legal-pages/${id}/publish`, body),
  archive: (id: string) => send<AdminLegalPageResponse>('POST', `/admin/legal-pages/${id}/archive`),
  remove: (id: string) => send<ApiMessage>('DELETE', `/admin/legal-pages/${id}`),
  versions: (id: string) => request<LegalPageVersionsResponse>(`/admin/legal-pages/${id}/versions`),
  version: (id: string, version: number) => request<LegalPageVersionResponse>(`/admin/legal-pages/${id}/versions/${version}`),
  restore: (id: string, version: number) => send<AdminLegalPageResponse>('POST', `/admin/legal-pages/${id}/versions/${version}/restore`),
  businessInfo: () => request<BusinessInfoResponse>('/admin/business-info'),
  saveBusinessInfo: (info: BusinessInfo) => send<BusinessInfoResponse>('PUT', '/admin/business-info', info),
};
