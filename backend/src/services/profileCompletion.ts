import type { ProfileCompletion, ProfileFieldKey } from '@shopsphere/shared';
import { savedAddress, savedProfile } from '../validators/accountValidator.ts';

// How complete an account's profile is. This file is the only place that knows what counts and how
// much: the API sends the result, and the frontend shows it without calculating anything itself.
//
// To change the policy, edit PROFILE_FIELDS. Weights should add up to 100, but the percentage stays
// right if they don't.

/** The part of a user document the calculation reads. */
export interface CompletionUser {
  name?: string;
  email?: string;
  isEmailVerified?: boolean;
  phone?: string;
  avatar?: string;
  dateOfBirth?: string;
  addresses?: Iterable<{ isDefault?: boolean }>;
}

type Errors = Record<string, string>;

interface ProfileField {
  key: ProfileFieldKey;
  weight: number;
  /** `errors`: what the profile form's own rules say about the saved values. */
  isComplete: (user: CompletionUser, errors: Errors) => boolean;
}

const hasValidDefaultAddress = (user: CompletionUser) => {
  const address = [...(user.addresses ?? [])].find((a) => a.isDefault);
  return Boolean(address) && savedAddress.safeParse(address).success;
};

export const PROFILE_FIELDS: ProfileField[] = [
  { key: 'fullName', weight: 20, isComplete: (_u, errors) => !errors.name },
  // An address nobody has confirmed doesn't count: it may be mistyped or someone else's.
  { key: 'email', weight: 15, isComplete: (u, errors) => !errors.email && u.isEmailVerified === true },
  { key: 'profilePicture', weight: 10, isComplete: (u) => Boolean(u.avatar) },
  { key: 'phoneNumber', weight: 15, isComplete: (u, errors) => Boolean(u.phone) && !errors.phone },
  { key: 'dateOfBirth', weight: 10, isComplete: (u, errors) => Boolean(u.dateOfBirth) && !errors.dateOfBirth },
  { key: 'shippingAddress', weight: 30, isComplete: hasValidDefaultAddress },
];

export const profileCompletion = (user: CompletionUser, policy = PROFILE_FIELDS): ProfileCompletion => {
  const { name, email, phone, dateOfBirth } = user;
  const { error } = savedProfile.safeParse({ name, email, phone, dateOfBirth });
  const errors: Errors = Object.fromEntries((error?.issues ?? []).map((issue) => [String(issue.path[0]), issue.message]));

  const fields = policy.map(({ key, weight, isComplete }) => ({ key, weight, complete: isComplete(user, errors) }));
  const done = fields.filter((f) => f.complete);
  const sum = (list: { weight: number }[]) => list.reduce((total, f) => total + f.weight, 0);

  return {
    // Rounded down, so 100 always means that nothing is missing.
    completionPercentage: Math.floor((sum(done) / sum(fields)) * 100),
    completedFields: done.map((f) => f.key),
    incompleteFields: fields.filter((f) => !f.complete).map((f) => f.key),
    isComplete: done.length === fields.length,
    fields,
  };
};
