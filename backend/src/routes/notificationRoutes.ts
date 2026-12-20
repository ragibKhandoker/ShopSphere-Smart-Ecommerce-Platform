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
import { getPreferences, patchPreferences } from '../controllers/notificationPreferenceController.ts';
import { authMiddleware } from '../middleware/authMiddleware.ts';
import { notificationPreferencesLimiter, notificationWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { updatePreferencesRequest } from '../validators/notificationPreferenceValidator.ts';
import { listNotificationsRequest, notificationRequest } from '../validators/notificationValidator.ts';

// Every route needs a signed-in user, and only ever touches that user's notifications.
const router = Router();

router.use(authMiddleware);

router.get('/', validateRequest(listNotificationsRequest), getNotifications);
router.get('/unread-count', getUnreadCount);
router.get('/stats', getNotificationStats);
// What the account wants to be told about, on the site and by email (docs/NOTIFICATION_PREFERENCES.md).
router.get('/preferences', getPreferences);
router.patch('/preferences', notificationPreferencesLimiter, validateRequest(updatePreferencesRequest), patchPreferences);
// Before '/:id', or "clear-all" would be taken for an id.
router.patch('/mark-all-read', notificationWriteLimiter, markAllAsRead);
router.delete('/clear-all', notificationWriteLimiter, removeAllNotifications);
router.patch('/:id/read', notificationWriteLimiter, validateRequest(notificationRequest), markRead);
router.patch('/:id/unread', notificationWriteLimiter, validateRequest(notificationRequest), markUnread);
router.delete('/:id', notificationWriteLimiter, validateRequest(notificationRequest), removeNotification);

export default router;
