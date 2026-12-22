import { Router } from 'express';
import { getSellerQuestions, getUnansweredQuestions, postSellerAnswer, putSellerAnswer } from '../controllers/productQuestionController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { answerLimiter } from '../middleware/rateLimitMiddleware.ts';
import { requireApprovedSeller } from '../middleware/sellerMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { answerQuestionRequest, sellerQuestionsRequest, unansweredQuestionsRequest } from '../validators/productQuestionValidator.ts';

// Seller Center: questions about the signed-in seller's products (docs/PRODUCT_QA.md), at /api/v1/seller/questions.
// Answering needs an approved shop. Sellers can't delete questions; only a moderator can hide one.
const router = Router();

router.use(authMiddleware, authorize('seller'));

router.get('/', validateRequest(sellerQuestionsRequest), getSellerQuestions);
router.get('/unanswered', validateRequest(unansweredQuestionsRequest), getUnansweredQuestions);
router.post('/:questionId/answer', requireApprovedSeller, answerLimiter, validateRequest(answerQuestionRequest), postSellerAnswer);
router.put('/:questionId/answer', requireApprovedSeller, answerLimiter, validateRequest(answerQuestionRequest), putSellerAnswer);

export default router;
