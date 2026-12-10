// Input validation for the order endpoints. Same contract as the other validators:
// returns { data, errors } with only the allowed, cleaned fields.
import mongoose from 'mongoose';
import {
  MAX_ITEM_QTY,
  MAX_ORDER_ITEMS,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  type OrderStatus,
  type PaymentMethod,
} from '../models/Order.ts';

type Body = Record<string, unknown>;
type Errors = Record<string, string>;

export interface PlaceOrderInput {
  items: { productId: string; quantity: number }[];
  addressId: string;
  paymentMethod: PaymentMethod;
}

// POST /api/orders   body: { items: [{ productId, quantity }], addressId, paymentMethod }
// Prices are never read from the request: the server looks them up.
export const validatePlaceOrder = (body: Body = {}) => {
  const errors: Errors = {};
  const rawItems = Array.isArray(body.items) ? body.items : [];

  // Merge repeated products, so the same product can't dodge the quantity limit.
  const quantities = new Map<string, number>();
  for (const raw of rawItems) {
    const item = (raw ?? {}) as Body;
    const productId = typeof item.productId === 'string' ? item.productId : '';
    const quantity = Number(item.quantity);
    if (!mongoose.isValidObjectId(productId) || !Number.isInteger(quantity) || quantity < 1) {
      errors.items = 'Your cart has an item that is not valid. Please remove it and try again.';
      continue;
    }
    quantities.set(productId, (quantities.get(productId) ?? 0) + quantity);
  }
  const items = [...quantities].map(([productId, quantity]) => ({ productId, quantity }));

  if (!errors.items) {
    if (items.length === 0) errors.items = 'Your cart is empty';
    else if (items.length > MAX_ORDER_ITEMS) errors.items = `An order can have up to ${MAX_ORDER_ITEMS} different products`;
    else if (items.some((i) => i.quantity > MAX_ITEM_QTY)) {
      errors.items = `You can order up to ${MAX_ITEM_QTY} of each product`;
    }
  }

  const addressId = typeof body.addressId === 'string' ? body.addressId : '';
  if (!mongoose.isValidObjectId(addressId)) errors.addressId = 'Please choose a delivery address';

  const method = typeof body.paymentMethod === 'string' ? body.paymentMethod : 'cod';
  if (!(PAYMENT_METHODS as readonly string[]).includes(method)) errors.paymentMethod = 'Please choose a payment method';

  return { data: { items, addressId, paymentMethod: method as PaymentMethod } satisfies PlaceOrderInput, errors };
};

// PATCH /api/orders/:id/status   body: { status }
export const validateStatus = (body: Body = {}) => {
  const status = typeof body.status === 'string' ? body.status.toLowerCase() : '';
  const errors: Errors = {};
  if (!(ORDER_STATUSES as readonly string[]).includes(status)) {
    errors.status = `Status must be one of: ${ORDER_STATUSES.join(', ')}`;
  }
  return { data: { status: status as OrderStatus }, errors };
};
