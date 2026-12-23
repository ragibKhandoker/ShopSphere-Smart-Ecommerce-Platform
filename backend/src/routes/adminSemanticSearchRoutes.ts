import { Router } from 'express';
import { getSemanticSearchAdmin, retrySemanticEmbeddings } from '../controllers/semanticSearchController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { productWriteLimiter } from '../middleware/rateLimitMiddleware.ts';

// Admin: the state of product embeddings and the Atlas indexes (docs/SEMANTIC_SEARCH.md), at /api/v1/admin/semantic-search.
const router = Router();

router.use(authMiddleware, authorize('admin'));

router.get('/', getSemanticSearchAdmin);
router.post('/retry', productWriteLimiter, retrySemanticEmbeddings);

export default router;
