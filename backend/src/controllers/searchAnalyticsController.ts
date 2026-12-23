import type {
  FailedSearchesResponse,
  PopularSearchQueriesResponse,
  SearchAnalyticsOverviewResponse,
  SearchAnalyticsTrendsResponse,
  SearchFallbackStatsResponse,
  SearchFeedbackAnalyticsResponse,
  SearchFeedbackResponse,
} from '@shopsphere/shared';
import type { Request } from 'express';
import { searchAnalyticsConfig } from '../config/searchAnalytics.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { failedSearches, fallbackStats, feedbackAnalytics, popularQueries, searchOverview, searchTrends, windowOf } from '../services/searchAnalytics/dashboard.ts';
import { submitSearchFeedback } from '../services/searchAnalytics/feedback.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { accountVisitor } from '../utils/visitor.ts';
import { failedSearchesRequest, feedbackListRequest, popularQueriesRequest, searchAnalyticsRequest, searchFeedbackRequest } from '../validators/searchAnalyticsValidator.ts';

// Search feedback and the admin's search analytics (docs/SEARCH_ANALYTICS.md). The work is in services/searchAnalytics.

const userIdOf = (req: Request) => (req as Request & { user?: { id?: string } }).user?.id ?? null;

// POST /api/v1/search/feedback   { searchId, rating, reason?, comment? }   Guests and signed-in shoppers.
export const submitFeedback = async (req: Request, res: Reply<SearchFeedbackResponse>) => {
  const body = validated(req, searchFeedbackRequest).body;
  if (!searchAnalyticsConfig().enabled) return fail(res, 404, 'SEARCH_NOT_FOUND', 'Feedback isn’t being collected right now.');
  const userId = userIdOf(req);
  const outcome = await submitSearchFeedback(body, userId ? accountVisitor('search', userId).visitor : null);
  if (!outcome.ok) {
    return fail(res, 404, 'SEARCH_NOT_FOUND', outcome.why === 'expired' ? 'This search is too old for feedback. Thanks anyway!' : 'That search wasn’t found.');
  }
  res.status(outcome.updated ? 200 : 201).json({ success: true, updated: outcome.updated });
};

// ---------- Admin: /api/v1/admin/search-analytics/* ----------

// GET overview?range=&from=&to=
export const getSearchOverview = async (req: Request, res: Reply<SearchAnalyticsOverviewResponse>) => {
  const q = validated(req, searchAnalyticsRequest).query;
  res.json({ success: true, ...(await searchOverview(windowOf(q))) });
};

// GET trends?range=&from=&to=
export const getSearchTrends = async (req: Request, res: Reply<SearchAnalyticsTrendsResponse>) => {
  const q = validated(req, searchAnalyticsRequest).query;
  res.json({ success: true, ...(await searchTrends(windowOf(q))) });
};

// GET popular-queries?range=&from=&to=&page=&limit=
export const getPopularQueries = async (req: Request, res: Reply<PopularSearchQueriesResponse>) => {
  const q = validated(req, popularQueriesRequest).query;
  res.json({ success: true, ...(await popularQueries(windowOf(q), q)) });
};

// GET failed-searches?kind=zero_results|negative_feedback|fallback|slow&range=&from=&to=&page=&limit=
export const getFailedSearches = async (req: Request, res: Reply<FailedSearchesResponse>) => {
  const q = validated(req, failedSearchesRequest).query;
  res.json({ success: true, ...(await failedSearches(windowOf(q), q.kind, q)) });
};

// GET feedback?rating=&range=&from=&to=&page=&limit=
export const getSearchFeedback = async (req: Request, res: Reply<SearchFeedbackAnalyticsResponse>) => {
  const q = validated(req, feedbackListRequest).query;
  res.json({ success: true, ...(await feedbackAnalytics(windowOf(q), q)) });
};

// GET fallback-stats?range=&from=&to=
export const getFallbackStats = async (req: Request, res: Reply<SearchFallbackStatsResponse>) => {
  const q = validated(req, searchAnalyticsRequest).query;
  res.json({ success: true, ...(await fallbackStats(windowOf(q))) });
};
