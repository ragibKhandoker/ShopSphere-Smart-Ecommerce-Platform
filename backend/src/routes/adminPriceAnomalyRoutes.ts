import { Router } from 'express';
import { getAnomaly, listAnomalies, reviewAnomaly } from '../controllers/priceAnomalyController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { moderationWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { anomalyRequest, listRequest, reviewRequest } from '../validators/priceAnomalyValidator.ts';

// Price Anomaly Monitoring (docs/PRICE_ANOMALY.md), admins only. Sellers never reach these.
const router = Router();

router.use(authMiddleware, authorize('admin'));

router.get('/', validateRequest(listRequest), listAnomalies);
router.get('/:id', validateRequest(anomalyRequest), getAnomaly);
router.patch('/:id/review', moderationWriteLimiter, validateRequest(reviewRequest), reviewAnomaly);

export default router;
