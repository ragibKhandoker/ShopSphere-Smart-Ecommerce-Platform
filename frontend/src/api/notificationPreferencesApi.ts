// What the signed-in account wants to be told about, on the site and by email (docs/NOTIFICATION_PREFERENCES.md).
import type { NotificationPreferencesResponse, UpdateNotificationPreferencesRequest, UpdateNotificationPreferencesResponse } from '@shopsphere/shared';
import { request, send } from './client.ts';

export const notificationPreferencesApi = {
  get: () => request<NotificationPreferencesResponse>('/notifications/preferences'),
  /** Only what is given changes. */
  save: (changes: UpdateNotificationPreferencesRequest) => send<UpdateNotificationPreferencesResponse>('PATCH', '/notifications/preferences', changes),
};
