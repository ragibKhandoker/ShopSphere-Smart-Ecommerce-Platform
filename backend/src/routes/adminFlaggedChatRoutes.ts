import { Router } from 'express';
import {
  assign,
  checkAuditLog,
  createNote,
  dismiss,
  escalate,
  exportFlag,
  getAccess,
  getAdmins,
  getAnalytics,
  getAssignees,
  getAuditLog,
  getConversation,
  getFlag,
  getFlagAuditLog,
  getFlags,
  getSettings,
  putAdminAccess,
  putSettings,
  resolve,
  reveal,
  searchInConversation,
  setUnderReview,
} from '../controllers/chatFlagController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { requireChatAccess } from '../middleware/chatFlagMiddleware.ts';
import { chatFlagContentLimiter, chatFlagExportLimiter, chatFlagReadLimiter, chatFlagWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import {
  addChatFlagNoteRequest,
  assignChatFlagRequest,
  chatAccessRequest,
  chatFlagAnalyticsRequest,
  chatFlagAuditRequest,
  chatFlagConversationRequest,
  chatFlagRequest,
  chatFlagSettingsRequest,
  dismissChatFlagRequest,
  escalateChatFlagRequest,
  exportChatFlagRequest,
  listChatFlagsRequest,
  oneChatFlagAuditRequest,
  resolveChatFlagRequest,
  revealMessageRequest,
  searchConversationRequest,
  startReviewRequest,
} from '../validators/chatFlagValidator.ts';

// Flagged chats (docs/FLAGGED_CHATS.md). Being an admin is not enough here: requireChatAccess asks for an access level
// and records whoever has none. The limits come first, so nobody can fill the access log.
const router = Router();

router.use(authMiddleware);

const anybody = requireChatAccess();
const reviewers = requireChatAccess('super', 'security', 'compliance');
const supers = requireChatAccess('super');

// Only whether the signed-in admin has a level: for the menu.
router.get('/access', chatFlagReadLimiter, authorize('admin'), getAccess);

router.get('/', chatFlagReadLimiter, anybody, validateRequest(listChatFlagsRequest), getFlags);
router.get('/analytics', chatFlagReadLimiter, anybody, validateRequest(chatFlagAnalyticsRequest), getAnalytics);

router.get('/settings', chatFlagReadLimiter, supers, getSettings);
router.put('/settings', chatFlagWriteLimiter, supers, validateRequest(chatFlagSettingsRequest), putSettings);
router.get('/admins', chatFlagReadLimiter, supers, getAdmins);
router.put('/admins/:id/access', chatFlagWriteLimiter, supers, validateRequest(chatAccessRequest), putAdminAccess);
router.get('/audit-logs', chatFlagReadLimiter, supers, validateRequest(chatFlagAuditRequest), getAuditLog);
router.post('/audit-logs/verify', chatFlagExportLimiter, supers, checkAuditLog);

router.get('/:id', chatFlagReadLimiter, anybody, validateRequest(chatFlagRequest), getFlag);
router.get('/:id/conversation', chatFlagContentLimiter, anybody, validateRequest(chatFlagConversationRequest), getConversation);
router.post('/:id/conversation/search', chatFlagContentLimiter, anybody, validateRequest(searchConversationRequest), searchInConversation);
router.post('/:id/messages/:messageId/reveal', chatFlagContentLimiter, anybody, validateRequest(revealMessageRequest), reveal);
router.post('/:id/export', chatFlagExportLimiter, reviewers, validateRequest(exportChatFlagRequest), exportFlag);
router.get('/:id/assignees', chatFlagReadLimiter, reviewers, validateRequest(chatFlagRequest), getAssignees);
router.get('/:id/audit-logs', chatFlagReadLimiter, supers, validateRequest(oneChatFlagAuditRequest), getFlagAuditLog);

router.patch('/:id/status', chatFlagWriteLimiter, anybody, validateRequest(startReviewRequest), setUnderReview);
router.patch('/:id/assign', chatFlagWriteLimiter, reviewers, validateRequest(assignChatFlagRequest), assign);
router.post('/:id/notes', chatFlagWriteLimiter, anybody, validateRequest(addChatFlagNoteRequest), createNote);
router.post('/:id/escalate', chatFlagWriteLimiter, anybody, validateRequest(escalateChatFlagRequest), escalate);
router.post('/:id/resolve', chatFlagWriteLimiter, reviewers, validateRequest(resolveChatFlagRequest), resolve);
router.post('/:id/dismiss', chatFlagWriteLimiter, reviewers, validateRequest(dismissChatFlagRequest), dismiss);

export default router;
