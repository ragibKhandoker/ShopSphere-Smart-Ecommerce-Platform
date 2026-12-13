import type { CartLine } from '@shopsphere/shared';
import * as z from 'zod';
import { MAX_ITEM_QTY, MAX_ORDER_ITEMS } from '../models/Order.ts';
import { objectId, wholeNumber } from './commonValidator.ts';

// The cart lives in the browser. It is sent when a coupon is checked and when an order is placed:
// only which products and how many. A price, discount or total in it is refused: the server works
// those out from the database.

const BAD_ITEM = 'Your cart has an item that is not valid. Please remove it and try again.';
const EMPTY = 'Your cart is empty';

const cartLine = z.strictObject({
  productId: objectId(BAD_ITEM),
  quantity: wholeNumber(1, Number.MAX_SAFE_INTEGER, BAD_ITEM),
});

/** Adds up repeated products, so the same product can't dodge the quantity limit. */
const mergeLines = (lines: CartLine[]): CartLine[] => {
  const quantities = new Map<string, number>();
  for (const { productId, quantity } of lines) quantities.set(productId, (quantities.get(productId) ?? 0) + quantity);
  return [...quantities].map(([productId, quantity]) => ({ productId, quantity }));
};

export const cartItems = z
  .array(cartLine, EMPTY)
  .min(1, EMPTY)
  .transform(mergeLines)
  .refine((items) => items.length <= MAX_ORDER_ITEMS, `An order can have up to ${MAX_ORDER_ITEMS} different products`)
  .refine((items) => items.every((i) => i.quantity <= MAX_ITEM_QTY), `You can order up to ${MAX_ITEM_QTY} of each product`);
