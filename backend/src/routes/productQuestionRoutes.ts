import { Router } from 'express';
import { getProductQuestions, postQuestion, searchProductQuestions } from '../controllers/productQuestionController.ts';
import { authMiddleware, authorize, optionalAuth } from '../middleware/authMiddleware.ts';
import { questionAskLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { askQuestionRequest, productQuestionsRequest, searchProductQuestionsRequest } from '../validators/productQuestionValidator.ts';

// A product's public questions and answers (docs/PRODUCT_QA.md), at /api/v1/products/:productId/questions.
// Everyone reads them; only signed-in customers ask.
const router = Router({ mergeParams: true });

router.get('/', optionalAuth, validateRequest(productQuestionsRequest), getProductQuestions);
router.get('/search', optionalAuth, validateRequest(searchProductQuestionsRequest), searchProductQuestions);
router.post('/', authMiddleware, authorize('customer'), questionAskLimiter, validateRequest(askQuestionRequest), postQuestion);

export default router;
