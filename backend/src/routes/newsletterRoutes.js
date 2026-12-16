import { Router } from 'express';
import { subscribe } from '../controllers/newsletterController.ts';
import { newsletterLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { subscribeRequest } from '../validators/contentValidator.ts';

const router = Router();

router.post('/', newsletterLimiter, validateRequest(subscribeRequest), subscribe);

export default router;
