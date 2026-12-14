// Search history and popular searches. The server knows whose history it is from the access token.
import type {
  ApiOk,
  MergeSearchesRequest,
  PopularSearchesResponse,
  RecentSearchesResponse,
  SearchedRequest,
} from '@shopsphere/shared';
import { request, send } from './client.ts';

export const searchApi = {
  popular: () => request<PopularSearchesResponse>('/search/popular'),
  /** A guest's search: counted for the popular ones, not kept. */
  countGuest: (keyword: string) => send<ApiOk>('POST', '/search/events', { keyword } satisfies SearchedRequest),

  // Signed in. Every change answers with the whole list.
  recent: () => request<RecentSearchesResponse>('/search/recent'),
  add: (keyword: string) => send<RecentSearchesResponse>('POST', '/search/recent', { keyword } satisfies SearchedRequest),
  merge: (keywords: string[]) =>
    send<RecentSearchesResponse>('POST', '/search/recent/merge', { keywords } satisfies MergeSearchesRequest),
  remove: (id: string) => send<RecentSearchesResponse>('DELETE', `/search/recent/${encodeURIComponent(id)}`),
  clear: () => send<RecentSearchesResponse>('DELETE', '/search/recent/clear'),
};
