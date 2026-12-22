import type {
  CancellationHistoryResponse,
  CancellationListResponse,
  CancelRequestListResponse,
  InventoryTransactionListResponse,
  MyCancellationsResponse,
  SaveOrderResponse,
  SaveSellerOrderResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import Order from '../models/Order.ts';
import { audit } from '../services/auditLog.ts';
import { listCancellations, listCancelRequests, listMyCancellations } from '../services/cancellationLists.ts';
import {
  answerCancelRequest,
  askToCancel,
  cancelAsAdmin,
  cancelOwnOrder,
  cancelSellerOrder,
  updateRefund,
  type CancelResult,
} from '../services/cancellations.ts';
import { listInventoryTransactions } from '../services/inventory.ts';
import { findSellerOrder } from '../services/sellerOrders.ts';
import { fail, validationError, type Reply } from '../utils/apiResponse.ts';
import { orderJson } from '../utils/modelJson.ts';
import {
  adminAnswerCancelRequestRequest,
  adminCancelOrderRequest,
  answerCancelRequestRequest,
  askToCancelRequest,
  cancelOrderRequest,
  cancelSellerOrderRequest,
  listCancellationsRequest,
  listCancelRequestsRequest,
  listInventoryTransactionsRequest,
  myCancellationsRequest,
  updateRefundRequest,
} from '../validators/cancellationValidator.ts';
import { orderRequest } from '../validators/orderValidator.ts';

// Cancelling orders (docs/CANCELLATIONS.md), for customers, sellers and admins. Who is asking always comes
// from the verified JWT; what they may cancel is decided in services/cancellations.ts. Someone else's order
// answers exactly like one that doesn't exist.

const userOf = (req: Request) => (req as Request & { user: AuthUser }).user;

/** A cancellation or refund that went through, in the audit log. The reason text stays with the order. */
const auditCancel = (req: Request, result: CancelResult, action: 'order.cancelled' | 'order.payment_updated', description: string, metadata: Record<string, unknown> = {}) => {
  if ('problem' in result) return;
  audit(req, { action, category: 'business', description, resourceType: 'order', resourceId: String(result.orderId), metadata: { byRole: userOf(req).role, ...metadata } });
};

const orderNotFound = (res: Response) => fail(res, 404, 'NOT_FOUND', 'Order not found');

type Problem = Extract<CancelResult, { problem: string }>;
const notDone = (res: Response, result: Problem) =>
  result.problem === 'not_found' ? orderNotFound(res) : validationError(res, { status: result.message }, 409);

const doneMessage = (status: string) => (status === 'cancelled' ? 'Order cancelled' : 'The chosen items are cancelled');

/** Answers with the order as it is afterwards. Admins also get the customer. */
const replyWithOrder = async (req: Request, res: Reply<SaveOrderResponse>, result: CancelResult, message?: string) => {
  if ('problem' in result) return notDone(res, result);
  const query = Order.findById(result.orderId);
  const order = await (userOf(req).role === 'admin' ? query.populate('user', 'name email') : query);
  if (!order) return orderNotFound(res);
  res.json({ success: true, message: message ?? doneMessage(order.status), order: orderJson(order) });
};

// ---------- Customers ----------

// POST /api/v1/orders/:id/cancel   body: { reason, description?, items?, requestId? }
export const cancelOrder = async (req: Request, res: Reply<SaveOrderResponse>) => {
  const { params, body } = validated(req, cancelOrderRequest);
  const result = await cancelOwnOrder(userOf(req).id, params.id, body);
  auditCancel(req, result, 'order.cancelled', 'Order cancelled by the customer', { partial: Boolean(body.items?.length) });
  await replyWithOrder(req, res, result);
};

// POST /api/v1/orders/:id/cancellation-requests   body: { fulfillmentId, reason, description? }
export const requestCancellation = async (req: Request, res: Reply<SaveOrderResponse>) => {
  const { params, body } = validated(req, askToCancelRequest);
  await replyWithOrder(req, res, await askToCancel(userOf(req).id, params.id, body), 'Your request was sent');
};

// GET /api/v1/orders/my-cancellations?page=&limit=
export const getMyCancellations = async (req: Request, res: Reply<MyCancellationsResponse>) => {
  res.json({ success: true, ...(await listMyCancellations(userOf(req).id, validated(req, myCancellationsRequest).query)) });
};

// GET /api/v1/orders/:id/cancellation-history   Customers: only their own orders. Admins: any.
export const getCancellationHistory = async (req: Request, res: Reply<CancellationHistoryResponse>) => {
  const { id } = validated(req, orderRequest).params;
  const user = userOf(req);
  const order = await Order.findOne(user.role === 'admin' ? { _id: id } : { _id: id, user: user.id });
  if (!order) return orderNotFound(res);
  res.json({ success: true, cancellations: orderJson(order).cancellations });
};

// ---------- Sellers ----------

const sellerId = (req: Request) => new mongoose.Types.ObjectId(userOf(req).id);

const replyWithSellerOrder = async (req: Request, res: Reply<SaveSellerOrderResponse>, result: CancelResult, message?: string) => {
  if ('problem' in result) return notDone(res, result);
  const order = await findSellerOrder(sellerId(req), String(result.orderId));
  if (!order) return orderNotFound(res);
  res.json({ success: true, message: message ?? doneMessage(order.status), order });
};

// POST /api/v1/seller/orders/:id/cancel   body: { reason, description?, items?, requestId? }
export const cancelMyPart = async (req: Request, res: Reply<SaveSellerOrderResponse>) => {
  const { params, body } = validated(req, cancelSellerOrderRequest);
  const result = await cancelSellerOrder(sellerId(req), params.id, body);
  auditCancel(req, result, 'order.cancelled', 'Order items cancelled by the seller', { partial: Boolean(body.items?.length) });
  await replyWithSellerOrder(req, res, result);
};

const answered = (decision: 'accept' | 'decline') => (decision === 'accept' ? 'Request accepted. The items are cancelled.' : 'Request declined');

// POST /api/v1/seller/orders/:id/cancellation-request   body: { decision, answer? }
export const answerMyCancelRequest = async (req: Request, res: Reply<SaveSellerOrderResponse>) => {
  const { params, body } = validated(req, answerCancelRequestRequest);
  const result = await answerCancelRequest({ id: userOf(req).id, role: 'seller' }, params.id, body);
  await replyWithSellerOrder(req, res, result, answered(body.decision));
};

// GET /api/v1/seller/inventory/transactions?type=&search=&page=&limit=
export const getMyInventoryTransactions = async (req: Request, res: Reply<InventoryTransactionListResponse>) => {
  const { query } = validated(req, listInventoryTransactionsRequest);
  res.json({ success: true, ...(await listInventoryTransactions(query, sellerId(req))) });
};

// ---------- Admins ----------

// POST /api/v1/admin/orders/:id/cancel   body: { reason, description?, items?, override?, requestId? }
export const adminCancelOrder = async (req: Request, res: Reply<SaveOrderResponse>) => {
  const { params, body } = validated(req, adminCancelOrderRequest);
  const result = await cancelAsAdmin(userOf(req).id, params.id, body);
  auditCancel(req, result, 'order.cancelled', 'Order cancelled by an admin', { partial: Boolean(body.items?.length), override: Boolean(body.override) });
  await replyWithOrder(req, res, result);
};

// POST /api/v1/admin/orders/:id/cancellation-request   body: { fulfillmentId, decision, answer? }
export const adminAnswerCancelRequest = async (req: Request, res: Reply<SaveOrderResponse>) => {
  const { params, body } = validated(req, adminAnswerCancelRequestRequest);
  const { fulfillmentId, ...answer } = body;
  const result = await answerCancelRequest({ id: userOf(req).id, role: 'admin' }, params.id, answer, fulfillmentId);
  await replyWithOrder(req, res, result, answered(body.decision));
};

// PATCH /api/v1/admin/orders/:id/cancellations/:cancellationId/refund   body: { status, reference? }
export const adminUpdateRefund = async (req: Request, res: Reply<SaveOrderResponse>) => {
  const { params, body } = validated(req, updateRefundRequest);
  const result = await updateRefund(userOf(req).id, params.id, params.cancellationId, body);
  // Not the reference: it can be a payment transaction number.
  auditCancel(req, result, 'order.payment_updated', `Refund marked as ${body.status}`, { refundStatus: body.status, cancellationId: params.cancellationId });
  await replyWithOrder(req, res, result, `Refund marked as ${body.status}`);
};

// GET /api/v1/admin/cancellations?by=&type=&refund=&from=&to=&search=&page=&limit=
export const getCancellations = async (req: Request, res: Reply<CancellationListResponse>) => {
  res.json({ success: true, ...(await listCancellations(validated(req, listCancellationsRequest).query)) });
};

// GET /api/v1/admin/cancellation-requests?status=&page=&limit=
export const getCancelRequests = async (req: Request, res: Reply<CancelRequestListResponse>) => {
  res.json({ success: true, ...(await listCancelRequests(validated(req, listCancelRequestsRequest).query)) });
};

// GET /api/v1/admin/inventory/transactions?type=&search=&page=&limit=
export const getInventoryTransactions = async (req: Request, res: Reply<InventoryTransactionListResponse>) => {
  res.json({ success: true, ...(await listInventoryTransactions(validated(req, listInventoryTransactionsRequest).query)) });
};
