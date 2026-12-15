import { Router } from 'express';
import {
  getNotificationStats,
  getNotifications,
  getUnreadCount,
  markAllAsRead,
  markRead,
  markUnread,
  removeAllNotifications,
  removeNotification,
} from '../controllers/notificationController.ts';
import { authMiddleware } from '../middleware/authMiddleware.ts';
import { notificationWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { listNotificationsRequest, notificationRequest } from '../validators/notificationValidator.ts';

// Every route needs a signed-in user, and only ever touches that user's notifications.
const router = Router();

router.use(authMiddleware);

router.get('/', validateRequest(listNotificationsRequest), getNotifications);
router.get('/unread-count', getUnreadCount);
router.get('/stats', getNotificationStats);
// Before '/:id', or "clear-all" would be taken for an id.
router.patch('/mark-all-read', notificationWriteLimiter, markAllAsRead);
router.delete('/clear-all', notificationWriteLimiter, removeAllNotifications);
router.patch('/:id/read', notificationWriteLimiter, validateRequest(notificationRequest), markRead);
router.patch('/:id/unread', notificationWriteLimiter, validateRequest(notificationRequest), markUnread);
router.delete('/:id', notificationWriteLimiter, validateRequest(notificationRequest), removeNotification);

export default router;
