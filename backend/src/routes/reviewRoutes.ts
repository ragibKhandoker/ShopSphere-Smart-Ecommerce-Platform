import { Router } from 'express';
import { getMyReviews, putReview, removeReview } from '../controllers/reviewController.ts';
import { authMiddleware } from '../middleware/authMiddleware.ts';
import { reviewWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { deleteReviewRequest, myReviewsRequest, saveReviewRequest } from '../validators/storeValidator.ts';

// A customer's own reviews. Everyone reads a store's reviews at /api/v1/stores/:slug/reviews.
const router = Router();

router.use(authMiddleware);

router.get('/mine', validateRequest(myReviewsRequest), getMyReviews);
router.put('/', reviewWriteLimiter, validateRequest(saveReviewRequest), putReview);
router.delete('/:productId', reviewWriteLimiter, validateRequest(deleteReviewRequest), removeReview);

export default router;
