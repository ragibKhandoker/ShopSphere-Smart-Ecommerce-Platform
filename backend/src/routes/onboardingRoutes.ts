import { Router } from 'express';
import { getStatus, patchTask, patchTour, patchWelcome, patchWidget, postRestart } from '../controllers/onboardingController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { checkTaskRequest, roleOnlyRequest, updateTourRequest, updateWidgetRequest } from '../validators/onboardingValidator.ts';

// The first steps of a new account: welcome dialog, tour and setup checklist (docs/ONBOARDING.md).
const router = Router();

router.use(authMiddleware, authorize('customer', 'seller'));

router.get('/status', getStatus);
router.patch('/tour', validateRequest(updateTourRequest), patchTour);
router.post('/tour/restart', validateRequest(roleOnlyRequest), postRestart);
router.patch('/tasks', validateRequest(checkTaskRequest), patchTask);
router.patch('/welcome', validateRequest(roleOnlyRequest), patchWelcome);
router.patch('/widget', validateRequest(updateWidgetRequest), patchWidget);

export default router;
