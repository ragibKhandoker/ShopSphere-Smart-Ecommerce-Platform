// The signed-in user's notifications. The server knows whose they are from the access token.
import type {
  ClearNotificationsResponse,
  DeleteNotificationResponse,
  MarkAllNotificationsResponse,
  NotificationListResponse,
  NotificationQuery,
  NotificationStatsResponse,
  UnreadNotificationsResponse,
  UpdateNotificationResponse,
} from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

export const notificationApi = {
  list: (query: NotificationQuery = {}) => request<NotificationListResponse>(`/notifications${toQuery(query)}`),
  unread: () => request<UnreadNotificationsResponse>('/notifications/unread-count'),
  stats: () => request<NotificationStatsResponse>('/notifications/stats'),
  setRead: (id: string, read: boolean) =>
    send<UpdateNotificationResponse>('PATCH', `/notifications/${encodeURIComponent(id)}/${read ? 'read' : 'unread'}`),
  markAllRead: () => send<MarkAllNotificationsResponse>('PATCH', '/notifications/mark-all-read'),
  remove: (id: string) => send<DeleteNotificationResponse>('DELETE', `/notifications/${encodeURIComponent(id)}`),
  clear: () => send<ClearNotificationsResponse>('DELETE', '/notifications/clear-all'),
};
