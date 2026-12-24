import { Router } from 'express';
import {
  acceptPolicy,
  getAdminLegalPage,
  getAdminLegalPages,
  getLegalPage,
  getLegalPages,
  getLegalPageVersion,
  getLegalPageVersions,
  getPendingAcceptance,
  patchLegalPage,
  postLegalPage,
  postLegalPageArchive,
  postLegalPagePreview,
  postLegalPagePublish,
  postLegalPageRestore,
  removeLegalPage,
} from '../controllers/legalPageController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { legalWriteLimiter, policyAcceptLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import {
  acceptPolicyRequest,
  adminLegalPageRequest,
  archiveLegalPageRequest,
  createLegalPageRequest,
  legalPageRequest,
  legalPageVersionRequest,
  previewLegalPageRequest,
  publishLegalPageRequest,
  restoreLegalPageRequest,
  updateLegalPageRequest,
} from '../validators/legalPageValidator.ts';

// Legal pages (docs/LEGAL_PAGES.md), at /api/v1/legal-pages: published ones for everyone; agreeing needs a sign-in.
export const legalPageRoutes = Router();

legalPageRoutes.get('/', getLegalPages);
legalPageRoutes.get('/pending-acceptance', authMiddleware, getPendingAcceptance);
legalPageRoutes.get('/:slug', validateRequest(legalPageRequest), getLegalPage);
legalPageRoutes.post('/:slug/accept', authMiddleware, policyAcceptLimiter, validateRequest(acceptPolicyRequest), acceptPolicy);

// Admin: drafts, publishing and history, at /api/v1/admin/legal-pages.
export const adminLegalPageRoutes = Router();

adminLegalPageRoutes.use(authMiddleware, authorize('admin'));

adminLegalPageRoutes.get('/', getAdminLegalPages);
adminLegalPageRoutes.post('/', legalWriteLimiter, validateRequest(createLegalPageRequest), postLegalPage);
adminLegalPageRoutes.post('/preview', legalWriteLimiter, validateRequest(previewLegalPageRequest), postLegalPagePreview);
adminLegalPageRoutes.get('/:id', validateRequest(adminLegalPageRequest), getAdminLegalPage);
adminLegalPageRoutes.patch('/:id', legalWriteLimiter, validateRequest(updateLegalPageRequest), patchLegalPage);
adminLegalPageRoutes.delete('/:id', legalWriteLimiter, validateRequest(adminLegalPageRequest), removeLegalPage);
adminLegalPageRoutes.post('/:id/publish', legalWriteLimiter, validateRequest(publishLegalPageRequest), postLegalPagePublish);
adminLegalPageRoutes.post('/:id/archive', legalWriteLimiter, validateRequest(archiveLegalPageRequest), postLegalPageArchive);
adminLegalPageRoutes.get('/:id/versions', validateRequest(adminLegalPageRequest), getLegalPageVersions);
adminLegalPageRoutes.get('/:id/versions/:version', validateRequest(legalPageVersionRequest), getLegalPageVersion);
adminLegalPageRoutes.post('/:id/versions/:version/restore', legalWriteLimiter, validateRequest(restoreLegalPageRequest), postLegalPageRestore);
