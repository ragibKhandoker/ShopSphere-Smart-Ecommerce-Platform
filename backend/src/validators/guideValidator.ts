import type { GuideStep, GuideTask, GuideType, UpdateGuideProgressRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { GUIDES, GUIDE_TYPES } from '../config/guideConfig.ts';
import { refuseWith } from './commonValidator.ts';

const guideType = z
  .string()
  .refine((v) => (GUIDE_TYPES as readonly string[]).includes(v), { error: 'There are two guides: customer and seller', ...refuseWith('NOT_FOUND', 404) })
  .transform((v) => v as GuideType);

// GET /api/v1/guide/progress/:guideType, POST /api/v1/guide/progress/:guideType/reset
export const guideRequest = { params: z.object({ guideType }) };

// PATCH /api/v1/guide/progress/:guideType
// Which steps and tasks exist depends on the guide in the address: guideProblem() checks that.
const MOST = 50;
const id = z.string('Must be the name of a step').max(40, 'Must be the name of a step');
export const updateGuideRequest = {
  params: z.object({ guideType }),
  body: z
    .strictObject({
      currentStep: z.number('currentStep must be a whole number').int('currentStep must be a whole number').min(1, 'The first step is 1').optional(),
      completedSteps: z.array(id, 'completedSteps must be a list of steps').max(MOST, 'Too many steps').optional(),
      tasks: z
        .record(id, z.boolean('A task is ticked (true) or not (false)'), 'tasks must be an object')
        .refine((t) => Object.keys(t).length <= MOST, 'Too many tasks')
        .optional(),
    })
    .refine((b) => Object.values(b).some((v) => v !== undefined), 'Nothing to save') satisfies z.ZodType<Omit<UpdateGuideProgressRequest, 'completedSteps' | 'tasks'>>,
};
type Update = z.infer<typeof updateGuideRequest.body>;

/** What isn't part of this guide, by field; null when all of it is. */
export const guideProblem = (type: GuideType, { currentStep, completedSteps, tasks }: Update): Record<string, string> | null => {
  const guide = GUIDES[type];
  if (currentStep && currentStep > guide.steps.length) return { currentStep: `This guide has ${guide.steps.length} steps` };
  if (completedSteps?.some((s) => !guide.steps.includes(s as GuideStep))) return { completedSteps: 'This guide has no such step' };
  if (tasks && Object.keys(tasks).some((t) => !guide.tasks.includes(t as GuideTask))) return { tasks: 'This guide has no such task' };
  return null;
};
