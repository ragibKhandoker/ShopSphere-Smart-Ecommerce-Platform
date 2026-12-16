import { Router } from 'express';
import {
  getCustomersAlsoBought,
  getFrequentlyBoughtTogether,
  getRecommendations,
  getSimilar,
  postCartCheck,
} from '../controllers/recommendationController.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { cartCheckRequest, fbtRequest, recommendationsRequest } from '../validators/recommendationValidator.ts';

// Product recommendations (docs/RECOMMENDATIONS.md). Public, like the products themselves; the cart lives in
// the browser, so checking products before adding them needs no account either.
const router = Router();

router.post('/cart-check', validateRequest(cartCheckRequest), postCartCheck);
router.get('/:productId', validateRequest(recommendationsRequest), getRecommendations);
router.get('/:productId/frequently-bought-together', validateRequest(fbtRequest), getFrequentlyBoughtTogether);
router.get('/:productId/similar', validateRequest(recommendationsRequest), getSimilar);
router.get('/:productId/customers-also-bought', validateRequest(recommendationsRequest), getCustomersAlsoBought);

export default router;
