// Public stores. Opening one needs no account; following does.
import type {
  ApiOk,
  ProductListResponse,
  StoreFollowResponse,
  StoreResponse,
  StoreReviewQuery,
  StoreReviewsResponse,
  StoreStatsResponse,
} from '@shopsphere/shared';
import type { ProductListQuery } from '../types/filters.ts';
import { request, send, toQuery } from './client.ts';

const path = (slug: string, part = '') => `/stores/${encodeURIComponent(slug)}${part}`;

export const storeApi = {
  get: (slug: string) => request<StoreResponse>(path(slug)),
  stats: (slug: string) => request<StoreStatsResponse>(path(slug, '/stats')),
  products: (slug: string, query: Partial<ProductListQuery> & { search?: string; facets?: boolean }) =>
    request<ProductListResponse>(path(slug, `/products${toQuery(query)}`)),
  reviews: (slug: string, query: StoreReviewQuery) => request<StoreReviewsResponse>(path(slug, `/reviews${toQuery(query)}`)),
  /** Counts the visit; the server leaves out repeated ones. */
  countView: (slug: string) => send<ApiOk>('POST', path(slug, '/view')),

  following: (slug: string) => request<StoreFollowResponse>(path(slug, '/follow')),
  follow: (slug: string) => send<StoreFollowResponse>('POST', path(slug, '/follow')),
  unfollow: (slug: string) => send<StoreFollowResponse>('DELETE', path(slug, '/follow')),
};
