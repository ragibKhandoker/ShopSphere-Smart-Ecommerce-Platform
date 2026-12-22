// Cookie consent (/api/v1/consent): saves this browser's anonymous decision so the shop can show admins the
// totals (docs/COOKIE_CONSENT.md). The consent cookie decides what runs; this copy is only a record.
import type {
  AdminConsentListResponse,
  AdminConsentQuery,
  ConsentResponse,
  ConsentStatsResponse,
  SaveConsentRequest,
} from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

export const consentApi = {
  save: (body: SaveConsentRequest) => send<ConsentResponse>('POST', '/consent', body),
  get: (consentId: string) => request<ConsentResponse>(`/consent/${encodeURIComponent(consentId)}`),
};

/** Admins only; the server checks it on every call. */
export const adminConsentApi = {
  list: (query: AdminConsentQuery) => request<AdminConsentListResponse>(`/admin/consent${toQuery(query)}`),
  stats: () => request<ConsentStatsResponse>('/admin/consent/stats'),
};
