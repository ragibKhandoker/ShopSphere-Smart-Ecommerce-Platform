import type {
  ChannelPreferences,
  NotificationChannel,
  NotificationPreferenceCategory,
  NotificationPreferences,
  UpdateNotificationPreferencesRequest,
  UserRole,
} from '@shopsphere/shared';
import mongoose from 'mongoose';
import NotificationPreference, { CHANNELS, PREFERENCE_CATEGORIES, PREFERENCE_KEYS } from '../models/NotificationPreference.ts';
import User from '../models/User.js';

// What an account wants to be told about, and how (docs/NOTIFICATION_PREFERENCES.md).
//
// notify(), notifyMany() and queueEmail() ask here before they deliver, and the email queue asks again right
// before sending. Nothing else has to check. Which category something belongs to: `preferenceOfNotice()`
// (views/notifications/preferences.ts) and `preferenceOfEmail()` (views/emails/preferences.ts).

type Chosen = Partial<Record<NotificationPreferenceCategory, Partial<ChannelPreferences> | null>> | null | undefined;

/** The settings before this feature: User.notificationPreferences, about price drops and low stock only. */
export type OldSettings = { priceDrop?: boolean; lowStock?: boolean; inApp?: boolean; email?: boolean } | null | undefined;

/**
 * What somebody had switched off before stays off until they choose again. Low-stock emails are off by default
 * now; who had asked for emails in so many words keeps them.
 */
const fromOldSettings = (old: OldSettings): Chosen => {
  if (!old) return null;
  const kind = (on: boolean | undefined, emailDefault: boolean) => ({
    inApp: on !== false && old.inApp !== false,
    email: on !== false && (old.email ?? emailDefault),
  });
  return { priceDropAlerts: kind(old.priceDrop, true), wishlistUpdates: kind(old.lowStock, false) };
};

const resolve = (category: NotificationPreferenceCategory, chosen: Chosen, old: Chosen): ChannelPreferences => {
  const on = (channel: NotificationChannel) =>
    chosen?.[category]?.[channel] ?? old?.[category]?.[channel] ?? PREFERENCE_CATEGORIES[category].defaults[channel];
  return { inApp: on('inApp'), email: on('email') };
};

/** Whether an account with this role has the category on its settings page. */
export const hasCategory = (role: UserRole, category: NotificationPreferenceCategory) => PREFERENCE_CATEGORIES[category].roles.includes(role);

const visibleTo = (role: UserRole, chosen: Chosen, old: OldSettings): NotificationPreferences =>
  Object.fromEntries(PREFERENCE_KEYS.filter((c) => hasCategory(role, c)).map((c) => [c, resolve(c, chosen, fromOldSettings(old))]));

// ---------- The account's own settings ----------

const load = async (userId: string) => {
  const [doc, user] = await Promise.all([
    NotificationPreference.findOne({ userId }).lean() as unknown as Promise<{ preferences?: Chosen } | null>,
    User.findById(userId).select('+notificationPreferences').lean() as unknown as Promise<{ notificationPreferences?: OldSettings } | null>,
  ]);
  return { chosen: doc?.preferences, old: user?.notificationPreferences };
};

export const readPreferences = async (userId: string, role: UserRole) => {
  const { chosen, old } = await load(userId);
  return visibleTo(role, chosen, old);
};

/** Whether they ever saved settings of their own, here or before there was a collection for it. */
export const hasChosenPreferences = async (userId: string) => {
  const [now, before] = await Promise.all([NotificationPreference.exists({ userId }), User.exists({ _id: userId, notificationPreferences: { $exists: true } })]);
  return Boolean(now ?? before);
};

/** Only what is given. Each switch is written by itself, so two tabs can't undo each other's change. */
export const changePreferences = async (userId: string, role: UserRole, changes: UpdateNotificationPreferencesRequest) => {
  const $set: Record<string, boolean> = {};
  for (const category of PREFERENCE_KEYS) {
    for (const channel of CHANNELS) {
      const value = changes[category]?.[channel];
      if (value !== undefined) $set[`preferences.${category}.${channel}`] = value;
    }
  }
  const save = () => NotificationPreference.updateOne({ userId }, { $set }, { upsert: true });
  try {
    await save();
  } catch (err) {
    // The first two changes at the same moment: the other one made the document.
    if ((err as { code?: number }).code !== 11000) throw err;
    await save();
  }
  return readPreferences(userId, role);
};

// ---------- Before something is delivered ----------

/**
 * Which of these accounts want this on this channel. Throws when the database can't be read: then nothing is
 * delivered, and the caller tries again later. Never a guess, or an opt-out could be ignored.
 */
export const wanting = async (userIds: readonly unknown[], category: NotificationPreferenceCategory, channel: NotificationChannel): Promise<Set<string>> => {
  const ids = userIds.map((id) => new mongoose.Types.ObjectId(String(id)));
  if (!ids.length) return new Set();
  // Only these two have old settings.
  const hasOld = category === 'priceDropAlerts' || category === 'wishlistUpdates';
  const [docs, users] = await Promise.all([
    NotificationPreference.find({ userId: { $in: ids } }).select(`userId preferences.${category}`).lean() as unknown as Promise<{ userId: unknown; preferences?: Chosen }[]>,
    (hasOld
      ? User.find({ _id: { $in: ids }, notificationPreferences: { $exists: true } }).select('+notificationPreferences').lean()
      : []) as unknown as { _id: unknown; notificationPreferences?: OldSettings }[],
  ]);
  const chosen = new Map(docs.map((d) => [String(d.userId), d.preferences]));
  const old = new Map(users.map((u) => [String(u._id), fromOldSettings(u.notificationPreferences)]));
  return new Set(ids.map(String).filter((id) => resolve(category, chosen.get(id), old.get(id))[channel]));
};

/** For one account. Without a category it is something everyone has to be told. */
export const wants = async (userId: unknown, category: NotificationPreferenceCategory | null, channel: NotificationChannel) =>
  !category || (await wanting([userId], category, channel)).has(String(userId));
