import { Router } from 'express';
import {
  addRecentSearch,
  clearRecentSearches,
  countGuestSearch,
  getPopularSearches,
  getRecentSearches,
  mergeRecentSearches,
  removeRecentSearch,
} from '../controllers/searchController.ts';
import { authMiddleware } from '../middleware/authMiddleware.ts';
import { requireCsrfHeader } from '../middleware/cookieAuthMiddleware.ts';
import { recentSearchLimiter, searchEventLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { mergeSearchesRequest, popularSearchesRequest, recentSearchRequest, searchedRequest } from '../validators/searchValidator.ts';

const router = Router();

// For everyone. Guests are recognised by a cookie, so other websites may not send events in their name.
router.get('/popular', validateRequest(popularSearchesRequest), getPopularSearches);
router.post('/events', searchEventLimiter, requireCsrfHeader, validateRequest(searchedRequest), countGuestSearch);

// The signed-in user's own history.
const own = [authMiddleware, recentSearchLimiter];
router.get('/recent', ...own, getRecentSearches);
router.post('/recent', ...own, validateRequest(searchedRequest), addRecentSearch);
router.post('/recent/merge', ...own, validateRequest(mergeSearchesRequest), mergeRecentSearches);
router.delete('/recent/clear', ...own, clearRecentSearches);
router.delete('/recent/:id', ...own, validateRequest(recentSearchRequest), removeRecentSearch);

export default router;
