import type { AnswerReturnRequest, RequestReturnRequest, UpdateReturnRefundRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { MAX_ITEM_QTY, MAX_ORDER_ITEMS, RETURN_REASONS, RETURN_STATUSES } from '../models/Order.ts';
import { ALWAYS, choice, flag, idInUrl, lineOfText, objectId, paging, wholeNumber } from './commonValidator.ts';
import { orderParams, requestId } from './orderValidator.ts';

// What the endpoints about returns accept (docs/RETURNS.md): what to return, how many and why, or the answer.
// Amounts, refunds and stock are never read from a request; whether the items can be returned depends on the
// order, so services/returns.ts checks that.

const QUANTITY = `The quantity must be a whole number from 1 to ${MAX_ITEM_QTY}`;
const ITEMS = 'Please choose what to return';

const returnParams = orderParams.extend({ returnId: idInUrl('Return not found', 'NOT_FOUND', 404) });

// POST /api/v1/orders/:id/returns
export const requestReturnRequest = {
  params: orderParams,
  body: z
    .strictObject({
      fulfillmentId: objectId('Package not found'),
      items: z
        .array(z.strictObject({ productId: objectId('Product not found'), quantity: wholeNumber(1, MAX_ITEM_QTY, QUANTITY) }), ITEMS)
        .min(1, ITEMS)
        .max(MAX_ORDER_ITEMS, ITEMS)
        .refine((list) => new Set(list.map((i) => i.productId)).size === list.length, 'Every product can be named only once'),
      reason: z.enum(RETURN_REASONS, 'Please choose a reason'),
      description: lineOfText('The description', { max: 500 }).optional(),
      requestId: requestId.optional(),
    })
    .refine(({ reason, description }) => reason !== 'other' || Boolean(description), {
      error: 'Please tell us the reason',
      path: ['description'],
      ...ALWAYS,
    }) satisfies z.ZodType<RequestReturnRequest>,
};

// PATCH /api/v1/seller/orders/:id/returns/:returnId and /api/v1/admin/orders/:id/returns/:returnId
export const answerReturnRequest = {
  params: returnParams,
  body: z
    .strictObject({
      decision: z.enum(['approve', 'reject', 'complete'], 'decision must be approve, reject or complete'),
      note: lineOfText('The note', { max: 500 }).optional(),
      restock: flag('restock must be true or false').optional(),
    })
    .refine(({ decision, note }) => decision !== 'reject' || Boolean(note), { error: 'Please tell the customer why', path: ['note'], ...ALWAYS })
    .refine(({ decision, restock }) => decision === 'complete' || restock === undefined, {
      error: 'restock goes only with complete',
      path: ['restock'],
      ...ALWAYS,
    }) satisfies z.ZodType<AnswerReturnRequest>,
};

// PATCH /api/v1/admin/orders/:id/returns/:returnId/refund
export const updateReturnRefundRequest = {
  params: returnParams,
  body: z.strictObject({
    status: z.enum(['processing', 'refunded', 'failed'], 'Status must be one of: processing, refunded, failed'),
    reference: lineOfText('The reference', { max: 100 }).optional(),
  }) satisfies z.ZodType<UpdateReturnRefundRequest>,
};

// GET /api/v1/admin/returns
export const listReturnsRequest = {
  query: z.object({ status: choice('status', ['all', ...RETURN_STATUSES], 'all'), ...paging(20) }),
};
