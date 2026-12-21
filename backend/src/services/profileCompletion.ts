import type { ProfileCompletion, ProfileFieldKey, SetupProgress } from '@shopsphere/shared';
import { savedAddress, savedProfile } from '../validators/accountValidator.ts';
import { setupProgress } from './setupProgress.ts';

// How complete an account's profile is. This file is the only place that knows what counts and how
// much: the API sends the result, and the frontend shows it without calculating anything itself.
//
// To change the policy, edit PROFILE_FIELDS. Weights should add up to 100, but the percentage stays
// right if they don't. Required is what an order can't be delivered without; the date of birth is on the
// profile page, but nobody needs it to shop, so it doesn't count.

/** The part of a user document the calculation reads. */
export interface CompletionUser {
  name?: string;
  email?: string;
  isEmailVerified?: boolean;
  phone?: string;
  avatar?: string;
  addresses?: Iterable<{ isDefault?: boolean }>;
  /** They saved their own notification settings (hasChosenPreferences). */
  preferencesChosen?: boolean;
}

type Errors = Record<string, string>;

interface ProfileField {
  key: ProfileFieldKey;
  weight: number;
  required: boolean;
  /** `errors`: what the profile form's own rules say about the saved values. */
  isComplete: (user: CompletionUser, errors: Errors) => boolean;
}

const hasValidDefaultAddress = (user: CompletionUser) => {
  const address = [...(user.addresses ?? [])].find((a) => a.isDefault);
  return Boolean(address) && savedAddress.safeParse(address).success;
};

export const PROFILE_FIELDS: ProfileField[] = [
  { key: 'fullName', weight: 15, required: true, isComplete: (_u, errors) => !errors.name },
  // An address nobody has confirmed doesn't count: it may be mistyped or someone else's.
  { key: 'email', weight: 20, required: true, isComplete: (u, errors) => !errors.email && u.isEmailVerified === true },
  { key: 'phoneNumber', weight: 15, required: true, isComplete: (u, errors) => Boolean(u.phone) && !errors.phone },
  { key: 'shippingAddress', weight: 25, required: true, isComplete: hasValidDefaultAddress },
  { key: 'profilePicture', weight: 10, required: false, isComplete: (u) => Boolean(u.avatar) },
  { key: 'notificationPreferences', weight: 15, required: false, isComplete: (u) => u.preferencesChosen === true },
];

export const profileSetup = (user: CompletionUser, policy = PROFILE_FIELDS): SetupProgress<ProfileFieldKey> => {
  const { name, email, phone } = user;
  const { error } = savedProfile.safeParse({ name, email, phone });
  const errors: Errors = Object.fromEntries((error?.issues ?? []).map((issue) => [String(issue.path[0]), issue.message]));
  return setupProgress(policy.map(({ key, weight, required, isComplete }) => ({ key, weight, required, complete: isComplete(user, errors) })));
};

export const profileCompletion = (user: CompletionUser, policy = PROFILE_FIELDS): ProfileCompletion => {
  const { percentage, isComplete, tasks } = profileSetup(user, policy);
  return {
    completionPercentage: percentage,
    completedFields: tasks.filter((f) => f.complete).map((f) => f.key),
    incompleteFields: tasks.filter((f) => !f.complete).map((f) => f.key),
    isComplete,
    fields: tasks,
  };
};
