import type {
  SaveSellerOrderResponse,
  SellerOrderHistoryResponse,
  SellerOrderListResponse,
  SellerOrderResponse,
  SellerOrderStatsResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import {
  cancelSellerOrderPart,
  findSellerOrder,
  listSellerOrders,
  moveSellerOrder,
  sellerOrderHistory,
  sellerOrderStats,
} from '../services/sellerOrders.ts';
import { fail, validationError, type Reply } from '../utils/apiResponse.ts';
import {
  cancelSellerOrderRequest,
  listSellerOrdersRequest,
  sellerOrderRequest,
  updateSellerOrderRequest,
} from '../validators/sellerValidator.ts';

// Seller Center, orders (docs/SELLER_ORDERS.md). The seller always comes from the verified JWT, and every
// query is limited to their own part of an order. Someone else's order answers like one that doesn't exist.

const sellerId = (req: Request) => new mongoose.Types.ObjectId((req as Request & { user: AuthUser }).user.id);

const orderNotFound = (res: Response) => fail(res, 404, 'NOT_FOUND', 'Order not found');

const notSaved = (res: Response, result: { problem: 'not_found' } | { problem: 'refused'; message: string }) =>
  result.problem === 'not_found' ? orderNotFound(res) : validationError(res, { status: result.message }, 409);

// GET /api/seller/orders?status=&payment=&range=&from=&to=&search=&sort=&page=&limit=
export const getSellerOrders = async (req: Request, res: Reply<SellerOrderListResponse>) => {
  const { query } = validated(req, listSellerOrdersRequest);
  res.json({ success: true, ...(await listSellerOrders(sellerId(req), query)) });
};

// GET /api/seller/orders/stats
export const getSellerOrderStats = async (req: Request, res: Reply<SellerOrderStatsResponse>) => {
  res.json({ success: true, stats: await sellerOrderStats(sellerId(req)) });
};

// GET /api/seller/orders/:id
export const getSellerOrder = async (req: Request, res: Reply<SellerOrderResponse>) => {
  const { id } = validated(req, sellerOrderRequest).params;
  const order = await findSellerOrder(sellerId(req), id);
  if (!order) return orderNotFound(res);
  res.json({ success: true, order });
};

// GET /api/seller/orders/:id/history
export const getSellerOrderHistory = async (req: Request, res: Reply<SellerOrderHistoryResponse>) => {
  const { id } = validated(req, sellerOrderRequest).params;
  const history = await sellerOrderHistory(sellerId(req), id);
  if (!history) return orderNotFound(res);
  res.json({ success: true, history });
};

// PATCH /api/seller/orders/:id/status   body: { status, note?, shipment? }
export const updateSellerOrder = async (req: Request, res: Reply<SaveSellerOrderResponse>) => {
  const { params, body } = validated(req, updateSellerOrderRequest);
  const result = await moveSellerOrder(sellerId(req), params.id, body);
  if ('problem' in result) return notSaved(res, result);
  res.json({ success: true, message: `Order marked as ${body.status.replaceAll('_', ' ')}`, order: result.order });
};

// POST /api/seller/orders/:id/cancel   body: { reason }
export const cancelSellerOrder = async (req: Request, res: Reply<SaveSellerOrderResponse>) => {
  const { params, body } = validated(req, cancelSellerOrderRequest);
  const result = await cancelSellerOrderPart(sellerId(req), params.id, body);
  if ('problem' in result) return notSaved(res, result);
  res.json({ success: true, message: 'Order cancelled', order: result.order });
};
