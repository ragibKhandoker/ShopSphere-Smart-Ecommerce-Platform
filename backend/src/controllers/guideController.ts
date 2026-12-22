import type { GuideProgressResponse, UpdateGuideProgressRequest } from '@shopsphere/shared';
import type { Request } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { readGuideProgress, resetGuideProgress, updateGuideProgress } from '../services/guideProgress.ts';
import { validationError, type Reply } from '../utils/apiResponse.ts';
import { guideProblem, guideRequest, updateGuideRequest } from '../validators/guideValidator.ts';

// The "How It Works" guides (docs/HOW_IT_WORKS.md). The account is always the signed-in one, never from the request.

const currentUserId = (req: Request) => (req as Request & { user: { id: string } }).user.id;

// GET /api/v1/guide/progress/:guideType
export const getProgress = async (req: Request, res: Reply<GuideProgressResponse>) => {
  const { guideType } = validated(req, guideRequest).params;
  res.json({ success: true, progress: await readGuideProgress(currentUserId(req), guideType) });
};

// PATCH /api/v1/guide/progress/:guideType   body: { currentStep?, completedSteps?, tasks? }
export const patchProgress = async (req: Request, res: Reply<GuideProgressResponse>) => {
  const { params, body } = validated(req, updateGuideRequest);
  const problem = guideProblem(params.guideType, body);
  if (problem) return validationError(res, problem);
  res.json({ success: true, progress: await updateGuideProgress(currentUserId(req), params.guideType, body as UpdateGuideProgressRequest) });
};

// POST /api/v1/guide/progress/:guideType/reset
export const resetProgress = async (req: Request, res: Reply<GuideProgressResponse>) => {
  const { guideType } = validated(req, guideRequest).params;
  res.json({ success: true, progress: await resetGuideProgress(currentUserId(req), guideType) });
};
