import * as z from 'zod';
import { NOTIFICATION_CATEGORIES } from '../models/Notification.ts';
import { choice, dayInUrl, idInUrl, paging, searchText } from './commonValidator.ts';

// The signed-in user's notifications (/api/v1/notifications). Whose they are always comes from the access token.

// GET /api/v1/notifications
export const listNotificationsRequest = {
  query: z
    .object({
      status: choice('status', ['all', 'unread', 'read'], 'all'),
      category: choice('category', ['all', ...NOTIFICATION_CATEGORIES], 'all'),
      search: searchText,
      sort: choice('sort', ['newest', 'oldest'], 'newest'),
      // Days in Bangladesh, both included.
      from: dayInUrl('from'),
      to: dayInUrl('to'),
      ...paging(10),
    })
    .refine(({ from, to }) => !from || !to || from <= to, { error: 'The first day must not be after the last one', path: ['from'] }),
};
export type NotificationFilters = z.output<typeof listNotificationsRequest.query>;

// PATCH /api/v1/notifications/:id/read and /unread, DELETE /api/v1/notifications/:id
export const notificationRequest = { params: z.object({ id: idInUrl('Invalid notification id', 'BAD_REQUEST') }) };
