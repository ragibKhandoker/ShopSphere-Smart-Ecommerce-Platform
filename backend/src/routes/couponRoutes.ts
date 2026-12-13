import { Router } from 'express';
import { getCoupon, getMyCoupons, getWelcomeOffer, validateCoupon } from '../controllers/couponController.ts';
import { authMiddleware } from '../middleware/authMiddleware.ts';
import { couponCheckLimiter } from '../middleware/rateLimitMiddleware.ts';

const router = Router();

router.get('/welcome-offer', getWelcomeOffer);

// Everything below needs a signed-in user, and only ever shows that user's coupons.
router.use(authMiddleware);

router.get('/my-coupons', getMyCoupons);
router.post('/validate', couponCheckLimiter, validateCoupon);
router.get('/:id', getCoupon);

export default router;
