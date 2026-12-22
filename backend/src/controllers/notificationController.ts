import type {
  ClearNotificationsResponse,
  DeleteNotificationResponse,
  MarkAllNotificationsResponse,
  NotificationListResponse,
  NotificationStatsResponse,
  UnreadNotificationsResponse,
  UpdateNotificationResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import {
  clearNotifications,
  deleteNotification,
  listNotifications,
  markAllRead,
  notificationStats,
  setRead,
  unreadSummary,
} from '../services/notifications.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { listNotificationsRequest, notificationRequest } from '../validators/notificationValidator.ts';

// The signed-in user's notifications. Somebody else's look like ones that don't exist (404).

const userId = (req: Request) => (req as Request & { user: { id: string } }).user.id;
const notFound = (res: Response) => fail(res, 404, 'NOT_FOUND', 'This notification no longer exists');

// GET /api/v1/notifications?status=&category=&search=&sort=&from=&to=&page=&limit=
export const getNotifications = async (req: Request, res: Reply<NotificationListResponse>) => {
  const { query } = validated(req, listNotificationsRequest);
  res.json({ success: true, ...(await listNotifications(userId(req), query)) });
};

// GET /api/v1/notifications/unread-count
export const getUnreadCount = async (req: Request, res: Reply<UnreadNotificationsResponse>) => {
  res.json({ success: true, ...(await unreadSummary(userId(req))) });
};

// GET /api/v1/notifications/stats
export const getNotificationStats = async (req: Request, res: Reply<NotificationStatsResponse>) => {
  res.json({ success: true, stats: await notificationStats(userId(req)) });
};

const change = (read: boolean) => async (req: Request, res: Reply<UpdateNotificationResponse>) => {
  const result = await setRead(userId(req), validated(req, notificationRequest).params.id, read);
  if (!result) return notFound(res);
  res.json({ success: true, ...result });
};

// PATCH /api/v1/notifications/:id/read
export const markRead = change(true);
// PATCH /api/v1/notifications/:id/unread
export const markUnread = change(false);

// PATCH /api/v1/notifications/mark-all-read
export const markAllAsRead = async (req: Request, res: Reply<MarkAllNotificationsResponse>) => {
  res.json({ success: true, message: 'All notifications are marked as read', ...(await markAllRead(userId(req))) });
};

// DELETE /api/v1/notifications/:id
export const removeNotification = async (req: Request, res: Reply<DeleteNotificationResponse>) => {
  const result = await deleteNotification(userId(req), validated(req, notificationRequest).params.id);
  if (!result) return notFound(res);
  res.json({ success: true, message: 'Notification deleted', ...result });
};

// DELETE /api/v1/notifications/clear-all
export const removeAllNotifications = async (req: Request, res: Reply<ClearNotificationsResponse>) => {
  res.json({ success: true, message: 'All notifications are deleted', ...(await clearNotifications(userId(req))) });
};
