import { Router } from 'express';
import { getShelfPage, getShelves, recordEvent } from '../controllers/homepageController.ts';
import { optionalAuth } from '../middleware/authMiddleware.ts';
import { productEventLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { productEventRequest, shelfPageRequest, shelvesRequest } from '../validators/homepageValidator.ts';

// The homepage's product shelves (docs/HOMEPAGE_SHELVES.md). Open to everyone; For You is personal when the
// request carries a valid access token.
const router = Router();

router.get('/shelves', optionalAuth, validateRequest(shelvesRequest), getShelves);
router.post('/events', productEventLimiter, optionalAuth, validateRequest(productEventRequest), recordEvent);
router.get('/:shelf', optionalAuth, validateRequest(shelfPageRequest), getShelfPage);

export default router;
