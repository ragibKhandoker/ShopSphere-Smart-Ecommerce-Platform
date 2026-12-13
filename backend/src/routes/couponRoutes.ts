import { Router } from 'express';
import { getCoupon, getMyCoupons, getWelcomeOffer, validateCoupon } from '../controllers/couponController.ts';
import { authMiddleware } from '../middleware/authMiddleware.ts';
import { couponCheckLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { couponRequest, validateCouponRequest } from '../validators/couponValidator.ts';

const router = Router();

router.get('/welcome-offer', getWelcomeOffer);

// Everything below needs a signed-in user, and only ever shows that user's coupons.
router.use(authMiddleware);

router.get('/my-coupons', getMyCoupons);
router.post('/validate', couponCheckLimiter, validateRequest(validateCouponRequest), validateCoupon);
router.get('/:id', validateRequest(couponRequest), getCoupon);

export default router;
