import type { NotificationPreferencesResponse, UpdateNotificationPreferencesResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { PREFERENCE_KEYS } from '../models/NotificationPreference.ts';
import { changePreferences, hasCategory, readPreferences } from '../services/notificationPreferences.ts';
import { validationError, type Reply } from '../utils/apiResponse.ts';
import { updatePreferencesRequest } from '../validators/notificationPreferenceValidator.ts';

// The signed-in user's notification settings (docs/NOTIFICATION_PREFERENCES.md). Whose they are always comes
// from the access token: there is no way to name somebody else's.

const account = (req: Request) => (req as Request & { user: AuthUser }).user;

// GET /api/v1/notifications/preferences
export const getPreferences = async (req: Request, res: Reply<NotificationPreferencesResponse>) => {
  const { id, role } = account(req);
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, preferences: await readPreferences(id, role) });
};

// PATCH /api/v1/notifications/preferences   { orderUpdates: { inApp?: true, email?: false }, … }
export const patchPreferences = async (req: Request, res: Reply<UpdateNotificationPreferencesResponse>) => {
  const { id, role } = account(req);
  const { body } = validated(req, updatePreferencesRequest);
  const notTheirs = PREFERENCE_KEYS.filter((c) => body[c] && !hasCategory(role, c));
  if (notTheirs.length) return validationError(res, Object.fromEntries(notTheirs.map((c) => [c, 'Your account doesn’t have this setting'])));
  res.json({ success: true, message: 'Your notification settings are saved', preferences: await changePreferences(id, role, body) });
};
