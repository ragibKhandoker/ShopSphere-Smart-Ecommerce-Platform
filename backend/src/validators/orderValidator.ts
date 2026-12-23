import type { ConfirmPaymentRequest, CreateOrderRequest, Shipment, UpdateOrderStatusRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { DELIVERY_FAILURE_REASONS, MAX_NOTE_LENGTH, ORDER_STATUSES, PAYMENT_METHODS } from '../models/Order.ts';
import { cartItems } from './cartValidator.ts';
import { ALWAYS, idInUrl, lineOfText, objectId, oneLine, optionalInUrl, paging, withoutTags } from './commonValidator.ts';
import { cleanCouponCode } from './couponValidator.ts';

// What the order endpoints (/api/v1/orders) accept.

const REQUEST_ID = 'requestId must be 16 to 64 letters, digits or dashes';
/** Chosen by the browser, so that sending something twice does it once. */
export const requestId = z.string(REQUEST_ID).regex(/^[\w-]{16,64}$/, REQUEST_ID);

const NOTE = `The note to the seller can be up to ${MAX_NOTE_LENGTH} characters`;
/**
 * Several lines of plain text. Characters nobody can see, or that turn the direction of the text around, are
 * taken out. Nothing else is refused: wherever it is shown, it is shown as text and never as HTML.
 */
const noteToSeller = z
  .string(NOTE)
  .overwrite((v) => withoutTags(v).replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]|[\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '').trim())
  .max(MAX_NOTE_LENGTH, NOTE)
  .transform((v) => v || undefined)
  .optional();

// POST /api/v1/orders
// No prices, discount, total or payment status: those are refused, and worked out by the server. `expectedTotal`
// is only compared with the result.
export const placeOrderRequest = {
  body: z.strictObject({
    items: cartItems,
    addressId: objectId('Please choose a delivery address'),
    paymentMethod: z.enum(PAYMENT_METHODS, 'Please choose a payment method').default('cod'),
    couponCode: z.preprocess(
      (v) => v || undefined,
      z.string('Invalid coupon code.').overwrite(cleanCouponCode).min(1, 'Invalid coupon code.').optional(),
    ),
    sellerNote: noteToSeller,
    expectedTotal: z.number('expectedTotal must be a number').min(0, 'expectedTotal must be a number').optional(),
    requestId: requestId.optional(),
  }) satisfies z.ZodType<CreateOrderRequest>,
};

export const orderParams = z.object({ id: idInUrl('Order not found', 'NOT_FOUND', 404) });

// GET /api/v1/orders/:id
export const orderRequest = { params: orderParams };

// GET /api/v1/orders/my-orders
export const myOrdersRequest = { query: z.object(paging(10)) };

// ---------- Admin ----------

const lowerCase = (v: unknown) => (typeof v === 'string' ? v.toLowerCase() : v);

const orderStatus = z.preprocess(lowerCase, z.enum(ORDER_STATUSES, `Status must be one of: ${ORDER_STATUSES.join(', ')}`));

// Cancelling needs a reason: cancellationValidator.ts.
const SETTABLE = ['placed', 'shipped', 'delivered', 'delivery_failed'] as const satisfies readonly UpdateOrderStatusRequest['status'][];
/** Nobody can judge a failed delivery without knowing what went wrong. */
export const FAILED_WHY = { error: 'Please say why it couldn’t be delivered', path: ['note'], ...ALWAYS };
/** Why a parcel couldn't be handed over (docs/COD_RISK.md). Left out: OTHER. */
export const failureReason = z
  .enum(DELIVERY_FAILURE_REASONS, `Failure reason must be one of: ${DELIVERY_FAILURE_REASONS.join(', ')}`)
  .optional();
const settableStatus = z.preprocess(lowerCase, z.enum(SETTABLE, `Status must be one of: ${SETTABLE.join(', ')}`));

// GET /api/v1/orders
export const listOrdersRequest = {
  query: z.object({ status: optionalInUrl(orderStatus.optional()), ...paging(20) }),
};

/** Today in Bangladesh, as YYYY-MM-DD. */
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });

/** A box of the shipping form. Left empty: undefined. */
const optionalText = (message: string, max: number) =>
  z
    .string(message)
    .overwrite((v) => oneLine(withoutTags(v)))
    .max(max, message)
    .transform((v) => v || undefined)
    .optional();

const LINK = 'Tracking link must start with http:// or https://';

export const shipmentDetails = z.strictObject({
  courier: optionalText('Courier name can be up to 60 characters', 60),
  trackingNumber: optionalText('Tracking number can be up to 60 characters', 60),
  trackingUrl: optionalText(LINK, 500).pipe(z.url({ protocol: /^https?$/, error: LINK }).optional()),
  estimatedDelivery: optionalText('Please enter a valid date', 10).pipe(
    z.iso
      .date('Please enter a valid date')
      .refine((day) => day >= today(), 'Expected delivery can’t be in the past')
      .optional(),
  ),
});

/** Without the empty boxes; undefined when nothing was filled in. */
export const filledIn = (details: Record<string, string | undefined> = {}): Shipment | undefined => {
  const filled = Object.entries(details).filter(([, value]) => value);
  return filled.length ? Object.fromEntries(filled) : undefined;
};

// PATCH /api/v1/orders/:id/status
// Which status may follow which depends on the order, so that is checked in the controller.
export const updateOrderStatusRequest = {
  params: orderParams,
  body: z
    .strictObject({
      status: settableStatus,
      note: lineOfText('The note', { max: 300 }).optional(),
      failureReason,
      shipment: shipmentDetails.optional(),
      fulfillmentId: objectId('Package not found').optional(),
    })
    .refine(({ status, note }) => status !== 'delivery_failed' || Boolean(note), FAILED_WHY)
    .refine(({ status, fulfillmentId }) => status !== 'delivery_failed' || Boolean(fulfillmentId), {
      error: 'Please say which package it is about',
      path: ['fulfillmentId'],
      ...ALWAYS,
    })
    // Shipping details belong to the moment an order is shipped.
    .transform(({ status, note, failureReason: why, shipment, fulfillmentId }): UpdateOrderStatusRequest => ({
      status,
      note,
      failureReason: status === 'delivery_failed' ? (why ?? 'OTHER') : undefined,
      fulfillmentId,
      shipment: status === 'shipped' ? filledIn(shipment) : undefined,
    })),
};

// PATCH /api/v1/orders/:id/payment
export const confirmPaymentRequest = {
  params: orderParams,
  body: z.strictObject({ status: z.literal('paid', 'Status must be paid') }) satisfies z.ZodType<ConfirmPaymentRequest>,
};
