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
import {
  approveCopiedPhoto,
  falsePositiveCopiedPhoto,
  flagCopiedPhoto,
  getCopiedPhoto,
  getHashStats,
  listCopiedPhotos,
  rejectCopiedPhoto,
  reprocessHashes,
  whitelistCopiedPhoto,
} from '../controllers/copiedPhotoController.ts';
import {
  cancelModerationJob,
  getJob,
  getJobs,
  getQueueStats,
  reanalyzeModerationListing,
  retryModerationJob,
  reviewModerationListing,
} from '../controllers/moderationJobController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { moderationRequeueLimiter, moderationWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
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
import {
  matchDecisionRequest,
  matchRejectRequest,
  matchRequest,
  matchesRequest,
  reprocessRequest,
} from '../validators/copiedPhotoValidator.ts';
import { cancelJobRequest, jobActionRequest, jobRequest, jobsRequest, reanalyzeRequest, reviewRequest } from '../validators/moderationJobValidator.ts';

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

// The AI Product Moderation Center (docs/AI_MODERATION_QUEUE.md).
router.get('/jobs', validateRequest(jobsRequest), getJobs);
router.get('/jobs/:jobId', validateRequest(jobRequest), getJob);
router.post('/jobs/:jobId/retry', moderationRequeueLimiter, validateRequest(jobActionRequest), retryModerationJob);
router.post('/jobs/:jobId/cancel', moderationWriteLimiter, validateRequest(cancelJobRequest), cancelModerationJob);
router.get('/queue/stats', getQueueStats);
router.patch('/listings/:productId/review', moderationWriteLimiter, validateRequest(reviewRequest), reviewModerationListing);
router.post('/listings/:productId/reanalyze', moderationRequeueLimiter, validateRequest(reanalyzeRequest), reanalyzeModerationListing);

// Copied-photo detection (docs/COPIED_PHOTOS.md).
router.get('/copied-images', validateRequest(matchesRequest), listCopiedPhotos);
router.get('/copied-images/:id', validateRequest(matchRequest), getCopiedPhoto);
router.post('/copied-images/:id/approve', moderationWriteLimiter, validateRequest(matchDecisionRequest), approveCopiedPhoto);
router.post('/copied-images/:id/reject', moderationWriteLimiter, validateRequest(matchRejectRequest), rejectCopiedPhoto);
router.post('/copied-images/:id/false-positive', moderationWriteLimiter, validateRequest(matchDecisionRequest), falsePositiveCopiedPhoto);
router.post('/copied-images/:id/flag', moderationWriteLimiter, validateRequest(matchDecisionRequest), flagCopiedPhoto);
router.post('/copied-images/:id/whitelist', moderationWriteLimiter, validateRequest(matchDecisionRequest), whitelistCopiedPhoto);
router.get('/image-hash-stats', getHashStats);
router.post('/reprocess-image-hashes', moderationWriteLimiter, validateRequest(reprocessRequest), reprocessHashes);

router.get('/analytics', validateRequest(analyticsRequest), getAnalytics);
router.get('/audit-logs', validateRequest(auditLogsRequest), getAuditLogs);

export default router;
