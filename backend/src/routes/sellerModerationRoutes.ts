import { Router } from 'express';
import { getSellerListing, getSellerListings } from '../controllers/listingModerationController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { moderationReadLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { listingRequest, sellerListingsRequest } from '../validators/listingModerationValidator.ts';

// A seller's own listings and where they stand in moderation (docs/LISTING_MODERATION.md). Read-only: a seller
// changes a listing's status only by editing it (PUT/PATCH /products/:id), which checks it again.
const router = Router();

router.use(authMiddleware, authorize('seller'), moderationReadLimiter);

router.get('/listings', validateRequest(sellerListingsRequest), getSellerListings);
router.get('/listings/:productId', validateRequest(listingRequest), getSellerListing);

export default router;
