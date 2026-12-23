// Search history and popular searches. The server knows whose history it is from the access token.
import type {
  ApiOk,
  MergeSearchesRequest,
  PopularSearchesResponse,
  RecentSearchesResponse,
  SearchedRequest,
  SearchFeedbackRequest,
  SearchFeedbackResponse,
  SearchResultEventRequest,
} from '@shopsphere/shared';
import { hasConsent } from '../utils/consent.ts';
import { request, send } from './client.ts';

export const searchApi = {
  popular: () => request<PopularSearchesResponse>('/search/popular'),
  /** A guest's search: counted for the popular ones, not kept. */
  countGuest: (keyword: string) => send<ApiOk>('POST', '/search/events', { keyword } satisfies SearchedRequest),

  /**
   * The first page of a search's results was shown, with these filters: for failed-search analytics
   * (docs/PRODUCT_DISCOVERY_ANALYTICS.md). The server counts the results itself. Only with analytics consent, and a
   * failure is nobody's business.
   */
  results: (body: SearchResultEventRequest) => {
    if (!hasConsent('analytics')) return;
    send<ApiOk>('POST', '/search/results', body).catch(() => {});
  },

  /** "Was this search helpful?" on Smart search results (docs/SEARCH_ANALYTICS.md). Sending again changes it. */
  feedback: (body: SearchFeedbackRequest) => send<SearchFeedbackResponse>('POST', '/search/feedback', body),

  // Signed in. Every change answers with the whole list.
  recent: () => request<RecentSearchesResponse>('/search/recent'),
  add: (keyword: string) => send<RecentSearchesResponse>('POST', '/search/recent', { keyword } satisfies SearchedRequest),
  merge: (keywords: string[]) =>
    send<RecentSearchesResponse>('POST', '/search/recent/merge', { keywords } satisfies MergeSearchesRequest),
  remove: (id: string) => send<RecentSearchesResponse>('DELETE', `/search/recent/${encodeURIComponent(id)}`),
  clear: () => send<RecentSearchesResponse>('DELETE', '/search/recent/clear'),
};
