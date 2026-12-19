import type { NotificationPreferences, UpdateNotificationPreferencesRequest } from '@shopsphere/shared';
import User from '../models/User.js';

// What an account wants to hear about its cart and wishlist (docs/CUSTOMER_ALERTS.md). Everything is on until it
// is switched off, so accounts from before these settings need no migration.

export const PREFERENCES = ['priceDrop', 'lowStock', 'inApp', 'email'] as const satisfies (keyof NotificationPreferences)[];

type Stored = Partial<NotificationPreferences> | null | undefined;

export const preferencesOf = (stored: Stored) => Object.fromEntries(PREFERENCES.map((p) => [p, stored?.[p] !== false])) as unknown as NotificationPreferences;

export const readPreferences = async (userId: string) => {
  const user = (await User.findById(userId).select('+notificationPreferences').lean()) as { notificationPreferences?: Stored } | null;
  return preferencesOf(user?.notificationPreferences);
};

/** Only the ones that are given. Each is written by itself, so two tabs can't undo each other's change. */
export const changePreferences = async (userId: string, changes: UpdateNotificationPreferencesRequest) => {
  const set = Object.fromEntries(PREFERENCES.flatMap((p) => (changes[p] === undefined ? [] : [[`notificationPreferences.${p}`, changes[p]]])));
  const user = (await User.findByIdAndUpdate(userId, { $set: set }, { returnDocument: 'after', timestamps: false })
    .select('+notificationPreferences')
    .lean()) as { notificationPreferences?: Stored } | null;
  return preferencesOf(user?.notificationPreferences);
};
