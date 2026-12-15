import { Router } from 'express';
import {
  endConversation,
  getChatUnreadCount,
  getConversationById,
  getConversations,
  getMessages,
  openConversation,
  postMessage,
  readConversation,
} from '../controllers/chatController.ts';
import { authMiddleware } from '../middleware/authMiddleware.ts';
import { chatWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import {
  conversationRequest,
  listConversationsRequest,
  listMessagesRequest,
  sendMessageRequest,
  startConversationRequest,
} from '../validators/chatValidator.ts';

// Customer–seller chat (docs/CHAT.md). Every route needs a signed-in account, and only ever shows the
// conversations it is in. Sending also has its own per-minute limit (services/chat.ts).
const router = Router();

router.use(authMiddleware);

router.get('/unread-count', getChatUnreadCount);
router.get('/conversations', validateRequest(listConversationsRequest), getConversations);
router.post('/conversations', chatWriteLimiter, validateRequest(startConversationRequest), openConversation);
router.get('/conversations/:id', validateRequest(conversationRequest), getConversationById);
router.get('/conversations/:id/messages', validateRequest(listMessagesRequest), getMessages);
router.post('/conversations/:id/messages', chatWriteLimiter, validateRequest(sendMessageRequest), postMessage);
router.patch('/conversations/:id/read', chatWriteLimiter, validateRequest(conversationRequest), readConversation);
router.patch('/conversations/:id/close', chatWriteLimiter, validateRequest(conversationRequest), endConversation);

export default router;
