import type { CartResponse, NotificationPreferencesResponse, SaveCartResponse, UpdateNotificationPreferencesResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { readCart, saveCart } from '../services/cart.ts';
import { changePreferences, readPreferences } from '../services/notificationPreferences.ts';
import type { Reply } from '../utils/apiResponse.ts';
import { preferencesRequest, saveCartRequest } from '../validators/customerAlertValidator.ts';

// The account's own cart, and its settings for price-drop and low-stock alerts (docs/CUSTOMER_ALERTS.md). Every
// route runs after authMiddleware; the account always comes from the access token.

const userId = (req: Request) => (req as Request & { user: { id: string } }).user.id;

// GET /api/cart
export const getCart = async (req: Request, res: Reply<CartResponse>) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, items: await readCart(userId(req)) });
};

// PUT /api/cart   { items }   The whole cart as the browser has it now.
export const putCart = async (req: Request, res: Reply<SaveCartResponse>) => {
  res.json({ success: true, items: await saveCart(userId(req), validated(req, saveCartRequest).body.items) });
};

// GET /api/users/notification-preferences
export const getPreferences = async (req: Request, res: Reply<NotificationPreferencesResponse>) => {
  res.json({ success: true, preferences: await readPreferences(userId(req)) });
};

// PUT /api/users/notification-preferences   { priceDrop?, lowStock?, inApp?, email? }
export const putPreferences = async (req: Request, res: Reply<UpdateNotificationPreferencesResponse>) => {
  const preferences = await changePreferences(userId(req), validated(req, preferencesRequest).body);
  res.json({ success: true, message: 'Your alert preferences are saved', preferences });
};
