import type { NotificationPreferenceCategory, UpdateNotificationPreferencesRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { PREFERENCE_KEYS } from '../models/NotificationPreference.ts';

const channels = (category: string) => {
  const onOff = (channel: string) => z.boolean(`${category}.${channel} must be true or false`).optional();
  return z
    .strictObject({ inApp: onOff('inApp'), email: onOff('email') })
    .refine((c) => c.inApp !== undefined || c.email !== undefined, `Say whether ${category} is on or off: inApp, email or both`)
    .optional();
};

const categories = Object.fromEntries(PREFERENCE_KEYS.map((c) => [c, channels(c)])) as Record<NotificationPreferenceCategory, ReturnType<typeof channels>>;

// PATCH /api/v1/notifications/preferences   Only known categories and channels, and only real booleans.
export const updatePreferencesRequest = {
  body: z
    .strictObject(categories)
    .refine((b) => Object.values(b).some((v) => v !== undefined), 'Send at least one setting to change') satisfies z.ZodType<UpdateNotificationPreferencesRequest>,
};
