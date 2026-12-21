import type { OnboardingRole } from '@shopsphere/shared';

// The tours themselves (texts and what they point at) are in frontend/src/components/onboarding/tourSteps.ts.
// The number of steps has to be the same here and there.

export const ONBOARDING_ROLES = ['customer', 'seller'] as const satisfies readonly OnboardingRole[];

export const TOUR_STEPS: Record<OnboardingRole, number> = { customer: 8, seller: 8 };

/** Opens the dashboard and starts the tour: the links in the welcome notifications and emails. */
export const TOUR_LINK: Record<OnboardingRole, string> = { customer: '/account?tour=start', seller: '/seller?tour=start' };
