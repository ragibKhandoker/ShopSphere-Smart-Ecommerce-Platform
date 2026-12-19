import { Router } from 'express';
import { cancelSubscription, getMySubscriptions, subscribe } from '../controllers/stockNotificationController.ts';
import { authMiddleware, optionalAuth } from '../middleware/authMiddleware.ts';
import { stockSubscribeLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { myStockNotificationsRequest, stockNotificationRequest, subscribeStockRequest } from '../validators/stockNotificationValidator.ts';

// "Notify me when available" (docs/STOCK_NOTIFICATIONS.md). Guests can subscribe with their email; the list
// and cancelling need an account, and only ever touch that account's own subscriptions.
const router = Router();

router.post('/subscribe', optionalAuth, stockSubscribeLimiter, validateRequest(subscribeStockRequest), subscribe);
router.get('/my-subscriptions', authMiddleware, validateRequest(myStockNotificationsRequest), getMySubscriptions);
router.delete('/:id', authMiddleware, validateRequest(stockNotificationRequest), cancelSubscription);

export default router;
