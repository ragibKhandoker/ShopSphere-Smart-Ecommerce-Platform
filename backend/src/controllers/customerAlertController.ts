import type { CartResponse, SaveCartResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { readCart, saveCart } from '../services/cart.ts';
import type { Reply } from '../utils/apiResponse.ts';
import { saveCartRequest } from '../validators/customerAlertValidator.ts';

// The account's own cart (docs/CUSTOMER_ALERTS.md). Every route runs after authMiddleware; the account always comes from the access token.

const userId = (req: Request) => (req as Request & { user: { id: string } }).user.id;

// GET /api/v1/cart
export const getCart = async (req: Request, res: Reply<CartResponse>) => {
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, items: await readCart(userId(req)) });
};

// PUT /api/v1/cart   { items }   The whole cart as the browser has it now.
export const putCart = async (req: Request, res: Reply<SaveCartResponse>) => {
  res.json({ success: true, items: await saveCart(userId(req), validated(req, saveCartRequest).body.items) });
};
