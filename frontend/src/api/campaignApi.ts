// Flash sales and campaigns (docs/CAMPAIGNS.md): customer pages, cart prices and the admin dashboard.
import type {
  AdminCampaignListResponse,
  AdminCampaignQuery,
  AdminCampaignResponse,
  ApiMessage,
  CampaignActionRequest,
  CampaignOverviewResponse,
  CampaignProductOptionsQuery,
  CampaignProductOptionsResponse,
  CampaignProductQuery,
  CampaignProductsResponse,
  CampaignResponse,
  CartPricesRequest,
  CartPricesResponse,
  SaveCampaignRequest,
  SaveCampaignResponse,
} from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';
import { sendForm } from './upload.ts';

const enc = encodeURIComponent;

export const campaignApi = {
  /** Active and upcoming campaigns, with the server's clock. */
  overview: () => request<CampaignOverviewResponse>('/campaigns'),
  bySlug: (slug: string) => request<CampaignResponse>(`/campaigns/${enc(slug)}`),
  products: (slug: string, query: CampaignProductQuery = {}) => request<CampaignProductsResponse>(`/campaigns/${enc(slug)}/products${toQuery(query)}`),
  /** What the cart costs now, campaign prices included (the server works them out). */
  cartPrices: (items: CartPricesRequest['items']) => send<CartPricesResponse>('POST', '/cart/prices', { items } satisfies CartPricesRequest),
};

export const adminCampaignApi = {
  list: (query: AdminCampaignQuery = {}) => request<AdminCampaignListResponse>(`/admin/campaigns${toQuery(query)}`),
  get: (id: string) => request<AdminCampaignResponse>(`/admin/campaigns/${enc(id)}`),
  create: (body: SaveCampaignRequest) => send<SaveCampaignResponse>('POST', '/admin/campaigns', body),
  update: (id: string, body: SaveCampaignRequest) => send<SaveCampaignResponse>('PUT', `/admin/campaigns/${enc(id)}`, body),
  pause: (id: string, note = '') => send<SaveCampaignResponse>('PATCH', `/admin/campaigns/${enc(id)}/pause`, (note ? { note } : {}) satisfies CampaignActionRequest),
  resume: (id: string) => send<SaveCampaignResponse>('PATCH', `/admin/campaigns/${enc(id)}/resume`, {}),
  cancel: (id: string, note = '') => send<SaveCampaignResponse>('PATCH', `/admin/campaigns/${enc(id)}/cancel`, (note ? { note } : {}) satisfies CampaignActionRequest),
  remove: (id: string) => send<ApiMessage>('DELETE', `/admin/campaigns/${enc(id)}`),
  uploadBanner: (id: string, file: File) => {
    const form = new FormData();
    form.append('images', file, file.name);
    return sendForm<SaveCampaignResponse>('PUT', `/admin/campaigns/${enc(id)}/banner`, form);
  },
  productOptions: (query: CampaignProductOptionsQuery = {}) => request<CampaignProductOptionsResponse>(`/admin/campaigns/product-options${toQuery(query)}`),
};
