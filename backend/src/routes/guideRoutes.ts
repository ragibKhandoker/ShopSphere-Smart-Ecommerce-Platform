import { Router } from 'express';
import { getProgress, patchProgress, resetProgress } from '../controllers/guideController.ts';
import { authMiddleware } from '../middleware/authMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { guideRequest, updateGuideRequest } from '../validators/guideValidator.ts';

// Progress in the "How It Works" guides (docs/HOW_IT_WORKS.md). Only for signed-in users: guests read the guides
// without an account, and their browser remembers where they were. Everyone may read both guides.
const router = Router();

router.use(authMiddleware);

router.get('/progress/:guideType', validateRequest(guideRequest), getProgress);
router.patch('/progress/:guideType', validateRequest(updateGuideRequest), patchProgress);
router.post('/progress/:guideType/reset', validateRequest(guideRequest), resetProgress);

export default router;
