// Promo codes (/api/v1/admin/promo-codes): admins only, the server checks it on every call.
// Customers use a code through couponApi.validate and ordersApi.place.
import type {
  ApiMessage,
  PromoCodeAnalyticsResponse,
  PromoCodeListResponse,
  PromoCodeOverviewResponse,
  PromoCodeQuery,
  PromoCodeResponse,
  SavePromoCodeRequest,
  SavePromoCodeResponse,
  SetPromoCodeStatusRequest,
} from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

const url = (id: string) => `/admin/promo-codes/${encodeURIComponent(id)}`;

export const promoCodeApi = {
  list: (query: PromoCodeQuery) => request<PromoCodeListResponse>(`/admin/promo-codes${toQuery(query)}`),
  get: (id: string) => request<PromoCodeResponse>(url(id)),
  create: (form: SavePromoCodeRequest) => send<SavePromoCodeResponse>('POST', '/admin/promo-codes', form),
  update: (id: string, form: SavePromoCodeRequest) => send<SavePromoCodeResponse>('PUT', url(id), form),
  setEnabled: (id: string, enabled: boolean) => send<SavePromoCodeResponse>('PATCH', `${url(id)}/status`, { enabled } satisfies SetPromoCodeStatusRequest),
  /** Only a code that was never used. */
  remove: (id: string) => send<ApiMessage>('DELETE', url(id)),
  /** All codes together, and the most used ones. */
  overview: () => request<PromoCodeOverviewResponse>('/admin/promo-codes/analytics'),
  analytics: (id: string, page = 1) => request<PromoCodeAnalyticsResponse>(`${url(id)}/analytics${toQuery({ page, limit: 10 })}`),
};
