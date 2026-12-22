import { Router } from 'express';
import {
  followStore,
  getFollow,
  getStore,
  getStoreProducts,
  getStoreReviews,
  getStoreStats,
  unfollowStore,
  viewStore,
} from '../controllers/storeController.ts';
import { authMiddleware } from '../middleware/authMiddleware.ts';
import { requireCsrfHeader } from '../middleware/cookieAuthMiddleware.ts';
import { followLimiter, storeViewLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { storeProductsRequest, storeRequest, storeReviewsRequest } from '../validators/storeValidator.ts';

// Public stores. A seller manages theirs under /api/v1/seller/shop.
const router = Router();

router.get('/:slug', validateRequest(storeRequest), getStore);
router.get('/:slug/stats', validateRequest(storeRequest), getStoreStats);
router.get('/:slug/products', validateRequest(storeProductsRequest), getStoreProducts);
router.get('/:slug/reviews', validateRequest(storeReviewsRequest), getStoreReviews);

// A guest is recognised by a cookie, so other websites may not send visits for them.
router.post('/:slug/view', storeViewLimiter, requireCsrfHeader, validateRequest(storeRequest), viewStore);

router.get('/:slug/follow', authMiddleware, followLimiter, validateRequest(storeRequest), getFollow);
router.post('/:slug/follow', authMiddleware, followLimiter, validateRequest(storeRequest), followStore);
router.delete('/:slug/follow', authMiddleware, followLimiter, validateRequest(storeRequest), unfollowStore);

export default router;
