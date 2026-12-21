import type { OnboardingRole, OnboardingStatus, UpdateTourRequest } from '@shopsphere/shared';
import { TOUR_STEPS } from '../config/onboardingConfig.ts';
import User from '../models/User.js';
import UserOnboarding, { type OnboardingDoc } from '../models/UserOnboarding.ts';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { hasChosenPreferences } from './notificationPreferences.ts';
import { profileSetup, type CompletionUser } from './profileCompletion.ts';
import { storeSetup, type SetupShop } from './storeSetup.ts';

// The first steps of an account: the welcome dialog, the tour and the setup checklist (docs/ONBOARDING.md).
// The welcome notifications and emails are in services/welcome.ts.
//
// An account without a document is older than this feature: no dialog and no card, until it starts the tour itself.

type Account = CompletionUser & { seller?: SetupShop | null };

/** Called when the account is created. Doing it again changes nothing. */
export const beginOnboarding = async (userId: unknown, role: unknown) => {
  if (role !== 'customer' && role !== 'seller') return;
  await upsert(String(userId), role, {});
};

/** One document per account, also when two requests make it at the same moment. */
const upsert = async (userId: string, role: OnboardingRole, $set: Partial<OnboardingDoc>) => {
  const save = () => UserOnboarding.updateOne({ userId, role }, { $set }, { upsert: true });
  try {
    await save();
  } catch (err) {
    if ((err as { code?: number }).code !== 11000) throw err;
    await save();
  }
};

/** null: the account is gone. */
export const onboardingStatus = async (userId: string, role: OnboardingRole): Promise<BeforeJson<OnboardingStatus> | null> => {
  const [user, doc] = await Promise.all([
    User.findById(userId).lean() as unknown as Promise<Account | null>,
    UserOnboarding.findOne({ userId, role }).lean() as unknown as Promise<OnboardingDoc | null>,
  ]);
  if (!user) return null;
  const setup = role === 'seller' ? await storeSetup(userId, user.seller ?? {}) : profileSetup({ ...user, preferencesChosen: await hasChosenPreferences(userId) });
  const totalSteps = TOUR_STEPS[role];
  const completed = doc?.tourCompleted ?? false;
  const skipped = doc?.skippedTour ?? false;
  return {
    role,
    showWelcome: Boolean(doc && !doc.welcomeModalSeen) && (role === 'customer' || user.seller?.status === 'approved'),
    showWidget: Boolean(doc && !doc.widgetDismissed) && !(setup.isComplete && (completed || skipped)),
    tour: { started: doc?.tourStarted ?? false, completed, skipped, currentStep: Math.min(doc?.currentTourStep ?? 1, totalSteps), totalSteps },
    setup,
    startedAt: doc?.createdAt ?? null,
  };
};

/**
 * Whoever finds their own way to the tour needs no welcome dialog any more. A seller who is still waiting for
 * approval keeps it: theirs comes when the shop opens.
 */
const seen = async (userId: string, role: OnboardingRole) =>
  role === 'customer' || (await User.exists({ _id: userId, 'seller.status': 'approved' })) ? { welcomeModalSeen: true } : {};

/** A completed tour stays completed: only a restart changes that, not a late answer of another tab. */
export const saveTour = async (userId: string, role: OnboardingRole, { currentStep, tourCompleted, skippedTour }: UpdateTourRequest) =>
  upsert(
    userId,
    role,
    {
      ...(await seen(userId, role)),
      ...(skippedTour === undefined ? { skippedTour: false } : { skippedTour }),
      // Skipping it in the welcome dialog isn't starting it.
      ...((currentStep || tourCompleted) && { tourStarted: true }),
      ...(currentStep && { currentTourStep: currentStep }),
      ...(tourCompleted && { tourCompleted: true, currentTourStep: TOUR_STEPS[role] }),
    },
  );

export const restartTour = async (userId: string, role: OnboardingRole) =>
  upsert(userId, role, { ...(await seen(userId, role)), tourStarted: true, tourCompleted: false, skippedTour: false, currentTourStep: 1 });

export const dismissWelcome = async (userId: string, role: OnboardingRole) => upsert(userId, role, await seen(userId, role));

export const setWidget = async (userId: string, role: OnboardingRole, dismissed: boolean) =>
  upsert(userId, role, { ...(await seen(userId, role)), widgetDismissed: dismissed });
