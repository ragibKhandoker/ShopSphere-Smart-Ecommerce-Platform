import { Router } from 'express';
import { getMyQuestions, postHelpful, postReport } from '../controllers/productQuestionController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { questionReportLimiter, questionVoteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { helpfulRequest, myQuestionsRequest, reportQuestionRequest } from '../validators/productQuestionValidator.ts';

// One question (docs/PRODUCT_QA.md): voting it helpful and reporting it, by any signed-in account; and the
// signed-in customer's own questions.
const router = Router();

router.use(authMiddleware);

router.get('/my-questions', authorize('customer'), validateRequest(myQuestionsRequest), getMyQuestions);
router.post('/:questionId/helpful', questionVoteLimiter, validateRequest(helpfulRequest), postHelpful);
router.post('/:questionId/report', questionReportLimiter, validateRequest(reportQuestionRequest), postReport);

export default router;
