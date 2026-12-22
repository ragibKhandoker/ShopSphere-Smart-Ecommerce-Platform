import type { CheckTaskRequest, OnboardingRole, OnboardingTaskKey, UpdateTourRequest, UpdateWidgetRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { ONBOARDING_ROLES, TOUR_STEPS } from '../config/onboardingConfig.ts';
import { PROFILE_FIELDS } from '../services/profileCompletion.ts';
import { STORE_TASKS } from '../services/storeSetup.ts';

// Whose onboarding it is comes from the access token. `role` may be in the body, but it has to be the account's own:
// the controller checks that.
const role = z.enum(ONBOARDING_ROLES, 'role must be customer or seller').optional();

const TASKS: Record<OnboardingRole, readonly OnboardingTaskKey[]> = {
  customer: PROFILE_FIELDS.map((f) => f.key),
  seller: STORE_TASKS.map((t) => t.key),
};
const yesOrNo = (field: string) => z.boolean(`${field} must be true or false`);

// PATCH /api/v1/onboarding/tour
const MOST = Math.max(...Object.values(TOUR_STEPS));
const step = 'currentStep must be a whole number';
export const updateTourRequest = {
  body: z
    .strictObject({
      role,
      currentStep: z.number(step).int(step).min(1, 'The first step is 1').max(MOST, `The last step is ${MOST}`).optional(),
      tourCompleted: yesOrNo('tourCompleted').optional(),
      skippedTour: yesOrNo('skippedTour').optional(),
    })
    .refine((b) => b.currentStep !== undefined || b.tourCompleted !== undefined || b.skippedTour !== undefined, 'Nothing to save')
    .refine((b) => !(b.tourCompleted && b.skippedTour), { error: 'A tour is completed or skipped, not both', path: ['skippedTour'] }) satisfies z.ZodType<UpdateTourRequest>,
};

// PATCH /api/v1/onboarding/tasks
export const checkTaskRequest = {
  body: z.strictObject({
    role,
    taskId: z.enum([...TASKS.customer, ...TASKS.seller], 'There is no such task'),
    completed: yesOrNo('completed'),
  }) satisfies z.ZodType<CheckTaskRequest>,
};

// PATCH /api/v1/onboarding/widget
export const updateWidgetRequest = {
  body: z.strictObject({ role, dismissed: yesOrNo('dismissed') }) satisfies z.ZodType<UpdateWidgetRequest>,
};

// PATCH /api/v1/onboarding/welcome, POST /api/v1/onboarding/tour/restart: the body may be left out.
export const roleOnlyRequest = { body: z.strictObject({ role }).optional() };
