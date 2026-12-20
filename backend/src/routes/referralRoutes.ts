import { Router } from 'express';
import { getDashboard, getHistory, getRewards, invite, validateCode } from '../controllers/referralController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { referralCheckLimiter, referralInviteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { inviteFriendRequest, referralHistoryRequest, validateReferralRequest } from '../validators/referralValidator.ts';

// Refer a friend (docs/REFERRALS.md).
const router = Router();

// Public: the sign-up page checks the code of a link.
router.get('/validate/:code', referralCheckLimiter, validateRequest(validateReferralRequest), validateCode);

// Everything below is about the signed-in account only. Sellers shop with the same account; admins don't.
router.use(authMiddleware, authorize('customer', 'seller'));
router.post('/invite', referralInviteLimiter, validateRequest(inviteFriendRequest), invite);
router.get('/dashboard', getDashboard);
router.get('/history', validateRequest(referralHistoryRequest), getHistory);
router.get('/rewards', getRewards);

export default router;
