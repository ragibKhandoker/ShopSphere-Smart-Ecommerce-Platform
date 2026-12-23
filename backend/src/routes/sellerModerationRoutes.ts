import { Router } from 'express';
import { getSellerListing, getSellerListings } from '../controllers/listingModerationController.ts';
import { getSellerOverview, resubmitSellerListing } from '../controllers/moderationJobController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { moderationReadLimiter, moderationRequeueLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { listingRequest, sellerListingsRequest } from '../validators/listingModerationValidator.ts';
import { resubmitRequest } from '../validators/moderationJobValidator.ts';

// A seller's own listings and where they stand in moderation (docs/LISTING_MODERATION.md). A seller changes a
// listing's status by editing it (PUT/PATCH /products/:id), which checks it again, or by sending a held listing for
// another check (resubmit, docs/AI_MODERATION_QUEUE.md). Never a score, a result or a status of their own choosing.
const router = Router();

router.use(authMiddleware, authorize('seller'), moderationReadLimiter);

router.get('/listings', validateRequest(sellerListingsRequest), getSellerListings);
router.get('/overview', getSellerOverview);
router.get('/listings/:productId', validateRequest(listingRequest), getSellerListing);
router.post('/listings/:productId/resubmit', moderationRequeueLimiter, validateRequest(resubmitRequest), resubmitSellerListing);

export default router;
