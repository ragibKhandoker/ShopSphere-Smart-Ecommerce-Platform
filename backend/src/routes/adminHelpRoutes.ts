import { Router } from 'express';
import { getAdminHelpArticle, getAdminHelpArticles, patchHelpArticle, postHelpArticle, removeHelpArticle } from '../controllers/helpArticleController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { helpArticleWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import {
  adminHelpArticleRequest,
  adminHelpArticlesRequest,
  createHelpArticleRequest,
  updateHelpArticleRequest,
} from '../validators/helpArticleValidator.ts';

// Admin: the Help Center's articles, drafts too (docs/AI_TOOL_BASED_ANSWERS.md), at /api/v1/admin/help-articles.
// PATCH with { status } publishes or unpublishes.
const router = Router();

router.use(authMiddleware, authorize('admin'));

router.get('/', validateRequest(adminHelpArticlesRequest), getAdminHelpArticles);
router.post('/', helpArticleWriteLimiter, validateRequest(createHelpArticleRequest), postHelpArticle);
router.get('/:id', validateRequest(adminHelpArticleRequest), getAdminHelpArticle);
router.patch('/:id', helpArticleWriteLimiter, validateRequest(updateHelpArticleRequest), patchHelpArticle);
router.delete('/:id', helpArticleWriteLimiter, validateRequest(adminHelpArticleRequest), removeHelpArticle);

export default router;
