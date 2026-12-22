import type { OnboardingResponse, OnboardingRole } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { dismissWelcome, onboardingStatus, restartTour, saveTour, setWidget } from '../services/onboarding.ts';
import { fail, validationError, type Reply } from '../utils/apiResponse.ts';
import { checkTaskRequest, roleOnlyRequest, updateTourRequest, updateWidgetRequest } from '../validators/onboardingValidator.ts';

// The first steps of the signed-in account (docs/ONBOARDING.md). Who it is and which role it has always come from the
// access token, never from the request.

const account = (req: Request) => (req as Request & { user: { id: string; role: OnboardingRole } }).user;

/** Answers with how everything is now, so the page never has to work it out. */
const reply = async (req: Request, res: Response) => {
  const { id, role } = account(req);
  const onboarding = await onboardingStatus(id, role);
  if (!onboarding) return fail(res, 404, 'USER_NOT_FOUND', 'User not found');
  res.json({ success: true, onboarding });
};

/** Refuses a body about the other role. True when it answered. */
const otherRole = (req: Request, res: Response, role: OnboardingRole | undefined) => {
  if (!role || role === account(req).role) return false;
  fail(res, 403, 'FORBIDDEN', `This is a ${account(req).role} account`);
  return true;
};

// GET /api/v1/onboarding/status
export const getStatus = (req: Request, res: Reply<OnboardingResponse>) => reply(req, res);

// PATCH /api/v1/onboarding/tour   body: { role?, currentStep?, tourCompleted?, skippedTour? }
export const patchTour = async (req: Request, res: Reply<OnboardingResponse>) => {
  const { body } = validated(req, updateTourRequest);
  if (otherRole(req, res, body.role)) return;
  const { id, role } = account(req);
  await saveTour(id, role, body);
  await reply(req, res);
};

// POST /api/v1/onboarding/tour/restart
export const postRestart = async (req: Request, res: Reply<OnboardingResponse>) => {
  if (otherRole(req, res, validated(req, roleOnlyRequest).body?.role)) return;
  const { id, role } = account(req);
  await restartTour(id, role);
  await reply(req, res);
};

// PATCH /api/v1/onboarding/tasks   body: { role?, taskId, completed }
// Nothing is saved. A page can't say that something is done: the account's own data decides.
export const patchTask = async (req: Request, res: Reply<OnboardingResponse>) => {
  const { body } = validated(req, checkTaskRequest);
  if (otherRole(req, res, body.role)) return;
  const { id, role } = account(req);
  const onboarding = await onboardingStatus(id, role);
  if (!onboarding) return fail(res, 404, 'USER_NOT_FOUND', 'User not found');
  const task = onboarding.setup.tasks.find((t) => t.key === body.taskId);
  if (!task) return validationError(res, { taskId: `A ${role} account has no such task` });
  if (body.completed && !task.complete) return fail(res, 409, 'CONFLICT', 'This isn’t done yet. It is ticked as soon as the information is saved.');
  res.json({ success: true, onboarding });
};

// PATCH /api/v1/onboarding/welcome   The welcome dialog was closed.
export const patchWelcome = async (req: Request, res: Reply<OnboardingResponse>) => {
  if (otherRole(req, res, validated(req, roleOnlyRequest).body?.role)) return;
  const { id, role } = account(req);
  await dismissWelcome(id, role);
  await reply(req, res);
};

// PATCH /api/v1/onboarding/widget   body: { role?, dismissed }
export const patchWidget = async (req: Request, res: Reply<OnboardingResponse>) => {
  const { body } = validated(req, updateWidgetRequest);
  if (otherRole(req, res, body.role)) return;
  const { id, role } = account(req);
  await setWidget(id, role, body.dismissed);
  await reply(req, res);
};
