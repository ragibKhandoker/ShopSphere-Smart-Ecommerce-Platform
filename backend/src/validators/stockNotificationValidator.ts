import type { SubscribeStockRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { email, idInUrl, paging } from './commonValidator.ts';

// Back-in-stock notifications (/api/v1/stock-notifications, docs/STOCK_NOTIFICATIONS.md).

// POST /api/v1/stock-notifications/subscribe. Whether a guest left the email out is checked in the controller:
// a signed-in customer's comes from their account, and one in the request is ignored.
export const subscribeStockRequest = {
  body: z.strictObject({
    productId: z.preprocess((v) => (typeof v === 'string' ? v : ''), idInUrl('Invalid product id', 'INVALID_PRODUCT_ID')),
    email: email.optional(),
  }) satisfies z.ZodType<SubscribeStockRequest>,
};

// GET /api/v1/stock-notifications/my-subscriptions
export const myStockNotificationsRequest = { query: z.object(paging(10, 50)) };

// DELETE /api/v1/stock-notifications/:id
export const stockNotificationRequest = {
  params: z.object({ id: idInUrl('Notification request not found', 'NOT_FOUND', 404) }),
};
