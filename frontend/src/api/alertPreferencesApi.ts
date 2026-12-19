// Which price-drop and low-stock alerts the signed-in account gets (docs/CUSTOMER_ALERTS.md).
import type { NotificationPreferencesResponse, UpdateNotificationPreferencesRequest, UpdateNotificationPreferencesResponse } from '@shopsphere/shared';
import { request, send } from './client.ts';

export const alertPreferencesApi = {
  get: () => request<NotificationPreferencesResponse>('/users/notification-preferences'),
  /** Only what is given changes. */
  save: (changes: UpdateNotificationPreferencesRequest) => send<UpdateNotificationPreferencesResponse>('PUT', '/users/notification-preferences', changes),
};
