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
import { cleanCouponCode } from './couponValidator.ts';

type Body = Record<string, unknown>;
type Errors = Record<string, string>;

export interface PlaceOrderInput {
  items: { productId: string; quantity: number }[];
  addressId: string;
  paymentMethod: PaymentMethod;
  /** Optional: names this checkout, so a repeated request can't create a second order. */
  requestId?: string;
  couponCode?: string;
}

const REQUEST_ID_RE = /^[\w-]{16,64}$/;

/** The cart as the browser sends it: which products, and how many. `error` is '' when it is fine. */
export const validateItems = (raw: unknown) => {
  const rawItems = Array.isArray(raw) ? raw : [];
  let error = '';

  // Merge repeated products, so the same product can't dodge the quantity limit.
  const quantities = new Map<string, number>();
  for (const raw of rawItems) {
    const item = (raw ?? {}) as Body;
    const productId = typeof item.productId === 'string' ? item.productId : '';
    const quantity = Number(item.quantity);
    if (!mongoose.isValidObjectId(productId) || !Number.isInteger(quantity) || quantity < 1) {
      error = 'Your cart has an item that is not valid. Please remove it and try again.';
      continue;
    }
    quantities.set(productId, (quantities.get(productId) ?? 0) + quantity);
  }
  const items = [...quantities].map(([productId, quantity]) => ({ productId, quantity }));

  if (!error) {
    if (items.length === 0) error = 'Your cart is empty';
    else if (items.length > MAX_ORDER_ITEMS) error = `An order can have up to ${MAX_ORDER_ITEMS} different products`;
    else if (items.some((i) => i.quantity > MAX_ITEM_QTY)) {
      error = `You can order up to ${MAX_ITEM_QTY} of each product`;
    }
  }
  return { items, error };
};

// POST /api/orders   body: { items: [{ productId, quantity }], addressId, paymentMethod, couponCode?, requestId? }
// Prices and the discount are never read from the request: the server works them out.
export const validatePlaceOrder = (body: Body = {}) => {
  const errors: Errors = {};
  const { items, error } = validateItems(body.items);
  if (error) errors.items = error;

  const addressId = typeof body.addressId === 'string' ? body.addressId : '';
  if (!mongoose.isValidObjectId(addressId)) errors.addressId = 'Please choose a delivery address';

  const method = typeof body.paymentMethod === 'string' ? body.paymentMethod : 'cod';
  if (!(PAYMENT_METHODS as readonly string[]).includes(method)) errors.paymentMethod = 'Please choose a payment method';

  const requestId = typeof body.requestId === 'string' && REQUEST_ID_RE.test(body.requestId) ? body.requestId : undefined;
  if (body.requestId !== undefined && !requestId) errors.requestId = 'requestId must be 16 to 64 letters, digits or dashes';

  const couponCode = body.couponCode ? cleanCouponCode(body.couponCode) : undefined;
  if (couponCode === '') errors.couponCode = 'Invalid coupon code.';

  const data: PlaceOrderInput = { items, addressId, paymentMethod: method as PaymentMethod, ...(requestId && { requestId }), ...(couponCode && { couponCode }) };
  return { data, errors };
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

/** Today in Bangladesh, as YYYY-MM-DD. */
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });

const isCalendarDay = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
};

const isWebUrl = (value: string) => {
  try {
    return ['http:', 'https:'].includes(new URL(value).protocol);
  } catch {
    return false;
  }
};

export interface ShipmentInput {
  courier?: string;
  trackingNumber?: string;
  trackingUrl?: string;
  estimatedDelivery?: string;
}

// The optional `shipment` of PATCH /api/orders/:id/status, read when an order is marked as shipped.
// Empty fields are left out; `data` is undefined when nothing was filled in.
export const validateShipment = (raw: unknown) => {
  const body = (raw && typeof raw === 'object' ? raw : {}) as Body;
  const text = (value: unknown) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '');
  const courier = text(body.courier);
  const trackingNumber = text(body.trackingNumber);
  const trackingUrl = text(body.trackingUrl);
  const estimatedDelivery = text(body.estimatedDelivery);

  const errors: Errors = {};
  if (courier.length > 60) errors.courier = 'Courier name can be up to 60 characters';
  if (trackingNumber.length > 60) errors.trackingNumber = 'Tracking number can be up to 60 characters';
  if (trackingUrl && (trackingUrl.length > 500 || !isWebUrl(trackingUrl))) {
    errors.trackingUrl = 'Tracking link must start with http:// or https://';
  }
  if (estimatedDelivery && !isCalendarDay(estimatedDelivery)) errors.estimatedDelivery = 'Please enter a valid date';
  else if (estimatedDelivery && estimatedDelivery < today()) errors.estimatedDelivery = 'Expected delivery can’t be in the past';

  const data: ShipmentInput = {
    ...(courier && { courier }),
    ...(trackingNumber && { trackingNumber }),
    ...(trackingUrl && { trackingUrl }),
    ...(estimatedDelivery && { estimatedDelivery }),
  };
  return { data: Object.keys(data).length ? data : undefined, errors };
};
