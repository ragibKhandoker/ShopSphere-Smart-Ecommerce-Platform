import type { OnboardingTour } from '../types/onboarding.ts';

/** What a setup card says about how far somebody is. `what` is being set up. */
export const setupMessage = (percentage: number, what: 'profile' | 'store' = 'profile') => {
  if (percentage >= 100) return `Your ${what} is complete!`;
  if (percentage > 60) return 'Almost there! Complete the remaining steps.';
  if (percentage > 30) return 'You’re making good progress!';
  return `Let’s get your ${what} started!`;
};

/** For the buttons that open the tour. */
export const tourVerb = (tour: OnboardingTour | undefined) => (tour?.completed ? 'Restart' : tour?.started ? 'Resume' : 'Start');
