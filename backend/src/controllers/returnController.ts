import type { ReturnListResponse, SaveOrderResponse, SaveSellerOrderResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import Order from '../models/Order.ts';
import { audit } from '../services/auditLog.ts';
import { answerReturn, listReturns, requestReturn, updateReturnRefund } from '../services/returns.ts';
import { findSellerOrder } from '../services/sellerOrders.ts';
import { fail, validationError, type Reply } from '../utils/apiResponse.ts';
import { orderJson } from '../utils/modelJson.ts';
import { answerReturnRequest, listReturnsRequest, requestReturnRequest, updateReturnRefundRequest } from '../validators/returnValidator.ts';

// Returns of delivered items (docs/RETURNS.md), for customers, sellers and admins. Who is asking always comes from
// the verified JWT; what they may do is decided in services/returns.ts. Someone else's order or return answers
// exactly like one that doesn't exist.

type Result = Awaited<ReturnType<typeof requestReturn>>;

const userOf = (req: Request) => (req as Request & { user: AuthUser }).user;
const notFound = (res: Response) => fail(res, 404, 'NOT_FOUND', 'Order not found');
const notDone = (res: Response, result: Extract<Result, { problem: string }>) =>
  result.problem === 'not_found' ? notFound(res) : validationError(res, { status: result.message }, 409);

/** A return that moved on, in the audit log. No reason text or note: those stay with the order. */
const auditReturn = (req: Request, result: Result, description: string, metadata: Record<string, unknown>) => {
  if ('problem' in result) return;
  audit(req, { action: 'order.return_updated', category: 'business', description, resourceType: 'order', resourceId: String(result.orderId), metadata: { byRole: userOf(req).role, ...metadata } });
};

const replyWithOrder = async (req: Request, res: Reply<SaveOrderResponse>, result: Result, message: string) => {
  if ('problem' in result) return notDone(res, result);
  const query = Order.findById(result.orderId);
  const order = await (userOf(req).role === 'admin' ? query.populate('user', 'name email') : query);
  if (!order) return notFound(res);
  res.json({ success: true, message, order: orderJson(order) });
};

const ANSWERED = {
  approve: 'Return approved. The customer can send the items back.',
  reject: 'Return rejected',
  complete: 'Return completed. The refund is on its way to ShopSphere’s refund list.',
} as const;

// POST /api/v1/orders/:id/returns   body: { fulfillmentId, items, reason, description?, requestId? }
export const createReturn = async (req: Request, res: Reply<SaveOrderResponse>) => {
  const { params, body } = validated(req, requestReturnRequest);
  const result = await requestReturn(userOf(req).id, params.id, body);
  auditReturn(req, result, 'Return requested by the customer', { status: 'requested', units: body.items.reduce((n, i) => n + i.quantity, 0) });
  await replyWithOrder(req, res, result, 'Your return request was sent');
};

// PATCH /api/v1/seller/orders/:id/returns/:returnId   body: { decision, note?, restock? }
export const answerMyReturn = async (req: Request, res: Reply<SaveSellerOrderResponse>) => {
  const { params, body } = validated(req, answerReturnRequest);
  const me = userOf(req).id;
  const result = await answerReturn({ id: me, role: 'seller' }, params.id, params.returnId, body);
  auditReturn(req, result, `Return ${body.decision}d by the seller`, { decision: body.decision, returnId: params.returnId });
  if ('problem' in result) return notDone(res, result);
  const order = await findSellerOrder(new mongoose.Types.ObjectId(me), params.id);
  if (!order) return notFound(res);
  res.json({ success: true, message: ANSWERED[body.decision], order });
};

// PATCH /api/v1/admin/orders/:id/returns/:returnId   body: { decision, note?, restock? }
export const adminAnswerReturn = async (req: Request, res: Reply<SaveOrderResponse>) => {
  const { params, body } = validated(req, answerReturnRequest);
  const result = await answerReturn({ id: userOf(req).id, role: 'admin' }, params.id, params.returnId, body);
  auditReturn(req, result, `Return ${body.decision}d by an admin`, { decision: body.decision, returnId: params.returnId });
  await replyWithOrder(req, res, result, ANSWERED[body.decision].replace(' The refund is on its way to ShopSphere’s refund list.', ' Send the refund when you can.'));
};

// PATCH /api/v1/admin/orders/:id/returns/:returnId/refund   body: { status, reference? }
export const adminUpdateReturnRefund = async (req: Request, res: Reply<SaveOrderResponse>) => {
  const { params, body } = validated(req, updateReturnRefundRequest);
  const result = await updateReturnRefund(userOf(req).id, params.id, params.returnId, body);
  // Not the reference: it can be a payment transaction number.
  auditReturn(req, result, `Return refund marked as ${body.status}`, { refundStatus: body.status, returnId: params.returnId });
  await replyWithOrder(req, res, result, `Refund marked as ${body.status}`);
};

// GET /api/v1/admin/returns?status=&page=&limit=
export const getReturns = async (req: Request, res: Reply<ReturnListResponse>) => {
  res.json({ success: true, ...(await listReturns(validated(req, listReturnsRequest).query)) });
};
