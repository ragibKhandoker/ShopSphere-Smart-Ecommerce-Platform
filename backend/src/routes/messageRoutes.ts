import { Router } from 'express';
import { getReceivedMessage, patchMessageRead } from '../controllers/adminMessageController.ts';
import { authMiddleware } from '../middleware/authMiddleware.ts';
import { notificationWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { receivedMessageRequest } from '../validators/adminMessageValidator.ts';

// A message from the ShopSphere team, as its recipient reads it (docs/ADMIN_MESSAGES.md): the page that the
// notification and the email link to. Only an account the message was sent to can open it.
const router = Router();

router.use(authMiddleware);

router.get('/:id', validateRequest(receivedMessageRequest), getReceivedMessage);
router.patch('/:id/read', notificationWriteLimiter, validateRequest(receivedMessageRequest), patchMessageRead);

export default router;
