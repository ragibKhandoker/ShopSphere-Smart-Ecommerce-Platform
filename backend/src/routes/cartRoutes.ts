import { Router } from 'express';
import { postCartPrices } from '../controllers/campaignController.ts';
import { getCart, putCart } from '../controllers/customerAlertController.ts';
import { authMiddleware, optionalAuth } from '../middleware/authMiddleware.ts';
import { cartPricesLimiter, cartWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { cartPricesRequest } from '../validators/campaignValidator.ts';
import { saveCartRequest } from '../validators/customerAlertValidator.ts';

// The browser has the cart, also a guest's. A signed-in account's is saved here as well, so it is there on other
// devices and its owner can be told about price drops and low stock (docs/CUSTOMER_ALERTS.md).
// /prices tells what its lines cost now, campaign prices included (docs/CAMPAIGNS.md), and what is left. Signed-in
// customers also learn how many more they may buy at a campaign price.
const router = Router();

router.post('/prices', cartPricesLimiter, optionalAuth, validateRequest(cartPricesRequest), postCartPrices);

router.route('/').get(authMiddleware, getCart).put(authMiddleware, cartWriteLimiter, validateRequest(saveCartRequest), putCart);

export default router;
