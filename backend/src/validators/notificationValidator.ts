import * as z from 'zod';
import { NOTIFICATION_CATEGORIES } from '../models/Notification.ts';
import { choice, idInUrl, paging, searchText } from './commonValidator.ts';

// The signed-in user's notifications (/api/notifications). Whose they are always comes from the access token.

// GET /api/notifications
export const listNotificationsRequest = {
  query: z.object({
    status: choice('status', ['all', 'unread', 'read'], 'all'),
    category: choice('category', ['all', ...NOTIFICATION_CATEGORIES], 'all'),
    search: searchText,
    sort: choice('sort', ['newest', 'oldest'], 'newest'),
    ...paging(10),
  }),
};

// PATCH /api/notifications/:id/read and /unread, DELETE /api/notifications/:id
export const notificationRequest = { params: z.object({ id: idInUrl('Invalid notification id', 'BAD_REQUEST') }) };
