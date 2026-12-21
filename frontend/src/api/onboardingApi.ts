// The welcome dialog, the site tour and the setup checklist of the signed-in account (docs/ONBOARDING.md).
// Every answer is the whole status, as it is now.
import type { OnboardingResponse, UpdateTourRequest } from '@shopsphere/shared';
import { request, send } from './client.ts';

export const onboardingApi = {
  status: () => request<OnboardingResponse>('/onboarding/status'),
  saveTour: (change: UpdateTourRequest) => send<OnboardingResponse>('PATCH', '/onboarding/tour', change),
  restartTour: () => send<OnboardingResponse>('POST', '/onboarding/tour/restart'),
  welcomeSeen: () => send<OnboardingResponse>('PATCH', '/onboarding/welcome'),
  setWidget: (dismissed: boolean) => send<OnboardingResponse>('PATCH', '/onboarding/widget', { dismissed }),
};
