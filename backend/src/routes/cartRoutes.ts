import { Router } from 'express';
import { postCartPrices } from '../controllers/campaignController.ts';
import { optionalAuth } from '../middleware/authMiddleware.ts';
import { cartPricesLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { cartPricesRequest } from '../validators/campaignValidator.ts';

// The cart lives in the browser; this tells what its lines cost now, campaign prices included (docs/CAMPAIGNS.md).
// Signed-in customers also learn how many more they may buy at a campaign price.
const router = Router();

router.post('/prices', cartPricesLimiter, optionalAuth, validateRequest(cartPricesRequest), postCartPrices);

export default router;
