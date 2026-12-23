import { Router } from 'express';
import { submitFeedback } from '../controllers/searchAnalyticsController.ts';
import {
  addRecentSearch,
  clearRecentSearches,
  countGuestSearch,
  countSearchResult,
  getPopularSearches,
  getRecentSearches,
  mergeRecentSearches,
  removeRecentSearch,
} from '../controllers/searchController.ts';
import { authMiddleware, optionalAuth } from '../middleware/authMiddleware.ts';
import { requireCsrfHeader } from '../middleware/cookieAuthMiddleware.ts';
import { recentSearchLimiter, searchEventLimiter, searchFeedbackLimiter, searchResultLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { searchFeedbackRequest } from '../validators/searchAnalyticsValidator.ts';
import { mergeSearchesRequest, popularSearchesRequest, recentSearchRequest, searchedRequest, searchResultRequest } from '../validators/searchValidator.ts';

const router = Router();

// For everyone. Guests are recognised by a cookie, so other websites may not send events in their name.
router.get('/popular', validateRequest(popularSearchesRequest), getPopularSearches);
router.post('/events', searchEventLimiter, requireCsrfHeader, validateRequest(searchedRequest), countGuestSearch);
// What a search found, for failed-search analytics (docs/PRODUCT_DISCOVERY_ANALYTICS.md). Guests and customers.
router.post('/results', searchResultLimiter, requireCsrfHeader, optionalAuth, validateRequest(searchResultRequest), countSearchResult);
// "Was this search helpful?" on Smart search results (docs/SEARCH_ANALYTICS.md). Guests and customers.
router.post('/feedback', searchFeedbackLimiter, requireCsrfHeader, optionalAuth, validateRequest(searchFeedbackRequest), submitFeedback);

// The signed-in user's own history.
const own = [authMiddleware, recentSearchLimiter];
router.get('/recent', ...own, getRecentSearches);
router.post('/recent', ...own, validateRequest(searchedRequest), addRecentSearch);
router.post('/recent/merge', ...own, validateRequest(mergeSearchesRequest), mergeRecentSearches);
router.delete('/recent/clear', ...own, clearRecentSearches);
router.delete('/recent/:id', ...own, validateRequest(recentSearchRequest), removeRecentSearch);

export default router;
