import { Router } from 'express';
import {
  getAssistantConversation,
  getAssistantConversations,
  getAssistantStatus,
  postAssistantMessage,
  removeAssistantConversation,
} from '../controllers/assistantController.ts';
import { authMiddleware, optionalAuth } from '../middleware/authMiddleware.ts';
import { assistantMessageLimiter, assistantReadLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import {
  assistantConversationRequest,
  deleteAssistantConversationRequest,
  listAssistantConversationsRequest,
  sendAssistantMessageRequest,
} from '../validators/assistantValidator.ts';

// The shopping assistant (docs/AI_TOOL_BASED_ANSWERS.md), at /api/v1/assistant. Guests can ask about products and
// policies; order questions need a signed-in account, which comes from the access token (optionalAuth).
const router = Router();

router.get('/status', getAssistantStatus);
router.post('/messages', optionalAuth, assistantMessageLimiter, validateRequest(sendAssistantMessageRequest), postAssistantMessage);
router.get('/conversations', authMiddleware, assistantReadLimiter, validateRequest(listAssistantConversationsRequest), getAssistantConversations);
router.get('/conversations/:id', optionalAuth, assistantReadLimiter, validateRequest(assistantConversationRequest), getAssistantConversation);
router.delete('/conversations/:id', optionalAuth, assistantReadLimiter, validateRequest(deleteAssistantConversationRequest), removeAssistantConversation);

export default router;
