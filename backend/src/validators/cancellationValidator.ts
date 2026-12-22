import type {
  AdminAnswerCancelRequest,
  AdminCancelOrderRequest,
  AnswerCancelRequest,
  AskToCancelRequest,
  CancelOrderRequest,
  CancelSellerOrderRequest,
  UpdateRefundRequest,
} from '@shopsphere/shared';
import * as z from 'zod';
import { INVENTORY_TRANSACTION_TYPES } from '../models/InventoryTransaction.ts';
import {
  ADMIN_CANCEL_REASONS,
  CANCEL_REQUEST_STATUSES,
  CANCEL_ROLES,
  CUSTOMER_CANCEL_REASONS,
  MAX_ITEM_QTY,
  MAX_ORDER_ITEMS,
  REFUND_STATUSES,
  SELLER_CANCEL_REASONS,
} from '../models/Order.ts';
import { ALWAYS, choice, dayInUrl, flag, idInUrl, lineOfText, objectId, paging, searchText, wholeNumber } from './commonValidator.ts';
import { orderParams, requestId } from './orderValidator.ts';

// What the endpoints about cancelling accept (docs/CANCELLATIONS.md). Only what to cancel, how many and why:
// amounts, refunds, stock and who is asking are never read from a request. Who may cancel what depends on
// the order, so that is checked in services/cancellations.ts.

const QUANTITY = `The quantity must be a whole number from 1 to ${MAX_ITEM_QTY}`;
const ITEMS = 'Please choose what to cancel';

const items = z
  .array(z.strictObject({ productId: objectId('Product not found'), quantity: wholeNumber(1, MAX_ITEM_QTY, QUANTITY) }), ITEMS)
  .min(1, ITEMS)
  .max(MAX_ORDER_ITEMS, ITEMS)
  .refine((list) => new Set(list.map((i) => i.productId)).size === list.length, 'Every product can be named only once')
  .optional();

const description = lineOfText('The description', { max: 500 }).optional();
const reasonFrom = <const T extends readonly string[]>(reasons: T) => z.enum(reasons, 'Please choose a reason');

const fields = { items, description, requestId: requestId.optional() };

const EXPLAIN: [(form: { reason?: unknown; description?: unknown }) => boolean, { error: string; path: string[] } & typeof ALWAYS] = [
  ({ reason, description }) => reason !== 'other' || Boolean(description),
  { error: 'Please tell us the reason', path: ['description'], ...ALWAYS },
];

// POST /api/v1/orders/:id/cancel
export const cancelOrderRequest = {
  params: orderParams,
  body: z.strictObject({ ...fields, reason: reasonFrom(CUSTOMER_CANCEL_REASONS) }).refine(...EXPLAIN) satisfies z.ZodType<CancelOrderRequest>,
};

// POST /api/v1/seller/orders/:id/cancel
export const cancelSellerOrderRequest = {
  params: orderParams,
  body: z.strictObject({ ...fields, reason: reasonFrom(SELLER_CANCEL_REASONS) }).refine(...EXPLAIN) satisfies z.ZodType<CancelSellerOrderRequest>,
};

// POST /api/v1/admin/orders/:id/cancel
export const adminCancelOrderRequest = {
  params: orderParams,
  body: z
    .strictObject({ ...fields, reason: reasonFrom(ADMIN_CANCEL_REASONS), override: flag('override must be true or false').optional() })
    .refine(...EXPLAIN)
    .refine(({ override, description }) => !override || Boolean(description), {
      error: 'Please explain why this goes beyond the normal rules',
      path: ['description'],
      ...ALWAYS,
    }) satisfies z.ZodType<AdminCancelOrderRequest>,
};

// POST /api/v1/orders/:id/cancellation-requests
export const askToCancelRequest = {
  params: orderParams,
  body: z
    .strictObject({ fulfillmentId: objectId('Package not found'), reason: reasonFrom(CUSTOMER_CANCEL_REASONS), description })
    .refine(...EXPLAIN) satisfies z.ZodType<AskToCancelRequest>,
};

const answerFields = {
  decision: z.enum(['accept', 'decline'], 'decision must be accept or decline'),
  answer: lineOfText('The answer', { max: 500 }).optional(),
};
const NEEDS_ANSWER: [(form: { decision?: unknown; answer?: unknown }) => boolean, { error: string; path: string[] } & typeof ALWAYS] = [
  ({ decision, answer }) => decision !== 'decline' || Boolean(answer),
  { error: 'Please tell the customer why', path: ['answer'], ...ALWAYS },
];

// POST /api/v1/seller/orders/:id/cancellation-request
export const answerCancelRequestRequest = {
  params: orderParams,
  body: z.strictObject(answerFields).refine(...NEEDS_ANSWER) satisfies z.ZodType<AnswerCancelRequest>,
};

// POST /api/v1/admin/orders/:id/cancellation-request
export const adminAnswerCancelRequestRequest = {
  params: orderParams,
  body: z
    .strictObject({ ...answerFields, fulfillmentId: objectId('Package not found') })
    .refine(...NEEDS_ANSWER) satisfies z.ZodType<AdminAnswerCancelRequest>,
};

// PATCH /api/v1/admin/orders/:id/cancellations/:cancellationId/refund
export const updateRefundRequest = {
  params: orderParams.extend({ cancellationId: idInUrl('Cancellation not found', 'NOT_FOUND', 404) }),
  body: z.strictObject({
    status: z.enum(['processing', 'refunded', 'failed'], 'Status must be one of: processing, refunded, failed'),
    reference: lineOfText('The reference', { max: 100 }).optional(),
  }) satisfies z.ZodType<UpdateRefundRequest>,
};

// ---------- Lists ----------

// GET /api/v1/admin/cancellations
export const listCancellationsRequest = {
  query: z
    .object({
      by: choice('by', ['all', ...CANCEL_ROLES], 'all'),
      type: choice('type', ['all', 'order', 'items'], 'all'),
      refund: choice('refund', ['all', 'any', ...REFUND_STATUSES], 'all'),
      from: dayInUrl('from'),
      to: dayInUrl('to'),
      search: searchText,
      ...paging(20),
    })
    .refine(({ from, to }) => !from || !to || from <= to, { error: 'The first day must not be after the last one', path: ['from'] }),
};
export type CancellationFilters = z.output<typeof listCancellationsRequest.query>;

// GET /api/v1/orders/my-cancellations
export const myCancellationsRequest = { query: z.object(paging(10)) };

// GET /api/v1/admin/cancellation-requests
export const listCancelRequestsRequest = {
  query: z.object({ status: choice('status', ['all', ...CANCEL_REQUEST_STATUSES], 'open'), ...paging(20) }),
};

// GET /api/v1/seller/inventory/transactions and GET /api/v1/admin/inventory/transactions
export const listInventoryTransactionsRequest = {
  query: z.object({ type: choice('type', ['all', ...INVENTORY_TRANSACTION_TYPES], 'all'), search: searchText, ...paging(20) }),
};
