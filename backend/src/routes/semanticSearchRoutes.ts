import { Router } from 'express';
import { getSemanticSearchStatus, getSemanticSuggestions, searchProductsSemantically } from '../controllers/semanticSearchController.ts';
import { semanticSearchLimiter, semanticSuggestLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { semanticSearchRequest, semanticSuggestionsRequest } from '../validators/semanticSearchValidator.ts';

// Semantic product search (docs/SEMANTIC_SEARCH.md), at /api/v1/products/semantic-search: public, no sign-in.
// Mounted before /products, so "semantic-search" is never read as a product id (the slug is reserved too).
const router = Router();

router.get('/', semanticSearchLimiter, validateRequest(semanticSearchRequest), searchProductsSemantically);
router.get('/suggestions', semanticSuggestLimiter, validateRequest(semanticSuggestionsRequest), getSemanticSuggestions);
router.get('/status', getSemanticSearchStatus);

export default router;
