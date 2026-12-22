import type { CancelStockNotificationResponse, MyStockNotificationsResponse, SubscribeStockResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { MAX_WAITING, accountEmail, alertsOff, cancelOwn, listOwn, subscribeToStock } from '../services/stockNotifications.ts';
import { fail, validationError, type Reply } from '../utils/apiResponse.ts';
import { myStockNotificationsRequest, stockNotificationRequest, subscribeStockRequest } from '../validators/stockNotificationValidator.ts';

// Back-in-stock notifications. Whose they are comes from the access token, never from the request.

const account = (req: Request) => (req as Request & { user?: { id: string } }).user?.id;

// POST /api/v1/stock-notifications/subscribe   { productId, email? }
// Guests get the same answer whether the address was on the list already or not.
export const subscribe = async (req: Request, res: Reply<SubscribeStockResponse>) => {
  const { productId, email: typed } = validated(req, subscribeStockRequest).body;
  const userId = account(req);
  const email = userId ? await accountEmail(userId) : typed;
  if (!email) return validationError(res, { email: 'Email is required' });

  const result = await subscribeToStock({ productId, email, userId });
  switch (result) {
    case 'not_found':
      return fail(res, 404, 'PRODUCT_NOT_FOUND', 'This product is no longer available');
    case 'not_sold':
      return fail(res, 409, 'PRODUCT_UNAVAILABLE', 'This product can’t be ordered at the moment, whatever its stock');
    case 'in_stock':
      return fail(res, 409, 'PRODUCT_IN_STOCK', 'Good news: this product is in stock. You can order it now.');
    case 'too_many':
      return fail(res, 409, 'STOCK_NOTIFICATION_LIMIT', `This address is already waiting for ${MAX_WAITING} products, which is the most we allow`);
  }
  const alreadySubscribed = Boolean(userId) && result === 'existing';
  const silent = Boolean(userId) && (await alertsOff(userId!));
  res.status(alreadySubscribed ? 200 : 201).json({
    success: true,
    message: silent
      ? 'You’re on the list, but your back-in-stock alerts are switched off. Switch them on in your notification settings to hear from us.'
      : alreadySubscribed
      ? 'You’re already on the list. We’ll notify you as soon as this product is back in stock.'
      : 'You’re on the list! We’ll notify you as soon as this product is back in stock.',
    alreadySubscribed,
    alertsOff: silent,
  });
};

// GET /api/v1/stock-notifications/my-subscriptions?page=&limit=
export const getMySubscriptions = async (req: Request, res: Reply<MyStockNotificationsResponse>) => {
  res.json({ success: true, ...(await listOwn(account(req)!, validated(req, myStockNotificationsRequest).query)) });
};

// DELETE /api/v1/stock-notifications/:id   Somebody else's is answered like one that doesn't exist.
export const cancelSubscription = async (req: Request, res: Reply<CancelStockNotificationResponse>) => {
  const result = await cancelOwn(account(req)!, validated(req, stockNotificationRequest).params.id);
  if (result === 'not_found') return fail(res, 404, 'NOT_FOUND', 'Notification request not found');
  if (result === 'closed') return fail(res, 409, 'CONFLICT', 'This one isn’t waiting any more, so there is nothing to cancel');
  res.json({ success: true, message: 'Cancelled. We won’t email you about this product.', subscription: result });
};
