import type { SaveCartRequest, UpdateNotificationPreferencesRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { MAX_CART_LINES } from '../models/Cart.ts';
import { objectId, wholeNumber } from './commonValidator.ts';

const BAD_ITEM = 'Your cart has an item that is not valid';
const MAX_QTY = 999;

/** The same product twice becomes one line. */
const merge = (items: SaveCartRequest['items']): SaveCartRequest['items'] => {
  const quantities = new Map<string, number>();
  for (const { productId, quantity } of items) quantities.set(productId, Math.min(MAX_QTY, (quantities.get(productId) ?? 0) + quantity));
  return [...quantities].map(([productId, quantity]) => ({ productId, quantity }));
};

// PUT /api/cart   { items: [{ productId, quantity }] }   Prices are refused: the server has its own.
export const saveCartRequest = {
  body: z.strictObject({
    items: z
      .array(z.strictObject({ productId: objectId(BAD_ITEM), quantity: wholeNumber(1, MAX_QTY, BAD_ITEM) }), 'items must be a list of products')
      .max(MAX_CART_LINES, `A cart can have up to ${MAX_CART_LINES} different products`)
      .transform(merge),
  }) satisfies z.ZodType<SaveCartRequest>,
};

const onOff = (name: string) => z.boolean(`${name} must be true or false`).optional();

// PUT /api/users/notification-preferences
export const preferencesRequest = {
  body: z
    .strictObject({ priceDrop: onOff('priceDrop'), lowStock: onOff('lowStock'), inApp: onOff('inApp'), email: onOff('email') })
    .refine((b) => Object.values(b).some((v) => v !== undefined), 'Send at least one setting to change') satisfies z.ZodType<UpdateNotificationPreferencesRequest>,
};
