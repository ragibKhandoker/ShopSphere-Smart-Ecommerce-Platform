import { Router } from 'express';
import {
  approveListing,
  createRule,
  deleteRule,
  escalateListing,
  getAnalytics,
  getAuditLogs,
  getListing,
  getQueue,
  listRules,
  previewRules,
  rejectListing,
  requestChanges,
  updateRule,
} from '../controllers/listingModerationController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { moderationWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import {
  analyticsRequest,
  approveRequest,
  auditLogsRequest,
  createRuleRequest,
  decisionRequest,
  escalateRequest,
  listRulesRequest,
  listingRequest,
  previewRequest,
  queueRequest,
  ruleIdRequest,
  updateRuleRequest,
} from '../validators/listingModerationValidator.ts';

// Listing moderation, admins only (docs/LISTING_MODERATION.md). Sellers have their own read-only routes
// (sellerModerationRoutes.ts) and never reach these.
const router = Router();

router.use(authMiddleware, authorize('admin'));

router.get('/rules', validateRequest(listRulesRequest), listRules);
router.post('/rules', moderationWriteLimiter, validateRequest(createRuleRequest), createRule);
router.post('/rules/preview', moderationWriteLimiter, validateRequest(previewRequest), previewRules);
router.patch('/rules/:id', moderationWriteLimiter, validateRequest(updateRuleRequest), updateRule);
router.delete('/rules/:id', moderationWriteLimiter, validateRequest(ruleIdRequest), deleteRule);

router.get('/queue', validateRequest(queueRequest), getQueue);
router.get('/listings/:productId', validateRequest(listingRequest), getListing);
router.post('/listings/:productId/approve', moderationWriteLimiter, validateRequest(approveRequest), approveListing);
router.post('/listings/:productId/reject', moderationWriteLimiter, validateRequest(decisionRequest), rejectListing);
router.post('/listings/:productId/request-changes', moderationWriteLimiter, validateRequest(decisionRequest), requestChanges);
router.post('/listings/:productId/escalate', moderationWriteLimiter, validateRequest(escalateRequest), escalateListing);

router.get('/analytics', validateRequest(analyticsRequest), getAnalytics);
router.get('/audit-logs', validateRequest(auditLogsRequest), getAuditLogs);

export default router;
