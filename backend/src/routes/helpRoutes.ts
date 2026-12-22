import { Router } from 'express';
import { getHelpArticle, getHelpArticles } from '../controllers/helpArticleController.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { helpArticleRequest, helpArticlesRequest } from '../validators/helpArticleValidator.ts';

// The Help Center (docs/AI_TOOL_BASED_ANSWERS.md), at /api/v1/help: published articles, for everyone.
const router = Router();

router.get('/articles', validateRequest(helpArticlesRequest), getHelpArticles);
router.get('/articles/:slug', validateRequest(helpArticleRequest), getHelpArticle);

export default router;
