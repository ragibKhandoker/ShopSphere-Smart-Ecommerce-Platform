import { Router } from 'express';
import {
  getFailedSearches,
  getFallbackStats,
  getPopularQueries,
  getSearchFeedback,
  getSearchOverview,
  getSearchTrends,
} from '../controllers/searchAnalyticsController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { failedSearchesRequest, feedbackListRequest, popularQueriesRequest, searchAnalyticsRequest } from '../validators/searchAnalyticsValidator.ts';

// Admin: Smart search analytics (docs/SEARCH_ANALYTICS.md), at /api/v1/admin/search-analytics.
const router = Router();

router.use(authMiddleware, authorize('admin'));

router.get('/overview', validateRequest(searchAnalyticsRequest), getSearchOverview);
router.get('/trends', validateRequest(searchAnalyticsRequest), getSearchTrends);
router.get('/popular-queries', validateRequest(popularQueriesRequest), getPopularQueries);
router.get('/failed-searches', validateRequest(failedSearchesRequest), getFailedSearches);
router.get('/feedback', validateRequest(feedbackListRequest), getSearchFeedback);
router.get('/fallback-stats', validateRequest(searchAnalyticsRequest), getFallbackStats);

export default router;
