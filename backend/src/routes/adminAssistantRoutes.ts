import { Router } from 'express';
import { getAssistantAnalytics } from '../controllers/assistantController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { assistantAnalyticsRequest } from '../validators/assistantValidator.ts';

// Admin: how the shopping assistant is used (docs/AI_TOOL_BASED_ANSWERS.md), at /api/v1/admin/assistant.
const router = Router();

router.use(authMiddleware, authorize('admin'));

router.get('/analytics', validateRequest(assistantAnalyticsRequest), getAssistantAnalytics);

export default router;
