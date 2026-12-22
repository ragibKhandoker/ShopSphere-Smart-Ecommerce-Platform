import { Router } from 'express';
import { getAdminQuestions, patchQuestion, postOfficialAnswer, putOfficialAnswer } from '../controllers/productQuestionController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { answerLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { adminQuestionsRequest, answerQuestionRequest, moderateQuestionRequest } from '../validators/productQuestionValidator.ts';

// Admin: every product question, moderation of reported content, and answers for ShopSphere's own products
// (docs/PRODUCT_QA.md), at /api/v1/admin/questions. Moderation hides; nothing is deleted.
const router = Router();

router.use(authMiddleware, authorize('admin'));

router.get('/', validateRequest(adminQuestionsRequest), getAdminQuestions);
router.patch('/:questionId', answerLimiter, validateRequest(moderateQuestionRequest), patchQuestion);
router.post('/:questionId/answer', answerLimiter, validateRequest(answerQuestionRequest), postOfficialAnswer);
router.put('/:questionId/answer', answerLimiter, validateRequest(answerQuestionRequest), putOfficialAnswer);

export default router;
