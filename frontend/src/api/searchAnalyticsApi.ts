// Admin > Search analytics (docs/SEARCH_ANALYTICS.md): Smart search usage, fallbacks and feedback. Admins only.
import type {
  FailedSearchesResponse,
  FailedSearchKind,
  PopularSearchQueriesResponse,
  SearchAnalyticsOverviewResponse,
  SearchAnalyticsRange,
  SearchAnalyticsTrendsResponse,
  SearchFallbackStatsResponse,
  SearchFeedbackAnalyticsResponse,
  SearchFeedbackRating,
} from '@shopsphere/shared';
import { request, toQuery } from './client.ts';

/** The period: a range, and for range=custom the first and last day (YYYY-MM-DD, Bangladesh time). */
export interface SearchAnalyticsPeriod {
  range: SearchAnalyticsRange;
  from?: string;
  to?: string;
}

const period = ({ range, from, to }: SearchAnalyticsPeriod) => (range === 'custom' ? { range, from, to } : { range });
const BASE = '/admin/search-analytics';

export const searchAnalyticsApi = {
  overview: (p: SearchAnalyticsPeriod, signal?: AbortSignal) => request<SearchAnalyticsOverviewResponse>(`${BASE}/overview${toQuery(period(p))}`, { signal }),
  trends: (p: SearchAnalyticsPeriod, signal?: AbortSignal) => request<SearchAnalyticsTrendsResponse>(`${BASE}/trends${toQuery(period(p))}`, { signal }),
  popularQueries: (p: SearchAnalyticsPeriod, page: number, signal?: AbortSignal) =>
    request<PopularSearchQueriesResponse>(`${BASE}/popular-queries${toQuery({ ...period(p), page, limit: 10 })}`, { signal }),
  failedSearches: (p: SearchAnalyticsPeriod, kind: FailedSearchKind, page: number, signal?: AbortSignal) =>
    request<FailedSearchesResponse>(`${BASE}/failed-searches${toQuery({ ...period(p), kind, page, limit: 10 })}`, { signal }),
  feedback: (p: SearchAnalyticsPeriod, page: number, rating?: SearchFeedbackRating, signal?: AbortSignal) =>
    request<SearchFeedbackAnalyticsResponse>(`${BASE}/feedback${toQuery({ ...period(p), page, limit: 10, rating })}`, { signal }),
  fallbackStats: (p: SearchAnalyticsPeriod, signal?: AbortSignal) => request<SearchFallbackStatsResponse>(`${BASE}/fallback-stats${toQuery(period(p))}`, { signal }),
};
