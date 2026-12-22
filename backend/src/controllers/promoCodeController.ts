import type { ApiMessage, PromoCodeAnalyticsResponse, PromoCodeListResponse, PromoCodeOverviewResponse, PromoCodeResponse, SavePromoCodeResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { createPromo, deletePromo, findPromo, listPromos, promoAnalytics, promoOverview, setPromoEnabled, updatePromo } from '../services/promoCodes.ts';
import { fail, validationError, type Reply } from '../utils/apiResponse.ts';
import { skipFor } from '../validators/commonValidator.ts';
import {
  createPromoCodeRequest,
  listPromoCodesRequest,
  promoCodeAnalyticsRequest,
  promoCodeRequest,
  promoCodeStatusRequest,
  updatePromoCodeRequest,
} from '../validators/promoCodeValidator.ts';

// Promo codes, for admins (/api/v1/admin/promo-codes). Customers use them at checkout: couponController.ts and
// orderController.ts.

const adminId = (req: Request) => (req as Request & { user: { id: string } }).user.id;
const notFound = (res: Response) => fail(res, 404, 'NOT_FOUND', 'Promo code not found');

// GET /api/v1/admin/promo-codes?status=&search=&page=&limit=   (search: part of the code or the description)
export const listPromoCodes = async (req: Request, res: Reply<PromoCodeListResponse>) => {
  const { status, search, page, limit } = validated(req, listPromoCodesRequest).query;
  const { total, ...list } = await listPromos({ status, search, skip: skipFor({ page, limit }), limit });
  res.json({ success: true, ...list, total, page, pages: Math.max(1, Math.ceil(total / limit)) });
};

// GET /api/v1/admin/promo-codes/analytics   All codes together, and the most used ones.
export const getPromoCodeOverview = async (_req: Request, res: Reply<PromoCodeOverviewResponse>) => {
  res.json({ success: true, overview: await promoOverview() });
};

// GET /api/v1/admin/promo-codes/:id
export const getPromoCode = async (req: Request, res: Reply<PromoCodeResponse>) => {
  const promoCode = await findPromo(validated(req, promoCodeRequest).params.id);
  if (!promoCode) return notFound(res);
  res.json({ success: true, promoCode });
};

// POST /api/v1/admin/promo-codes
export const createPromoCode = async (req: Request, res: Reply<SavePromoCodeResponse>) => {
  const result = await createPromo(validated(req, createPromoCodeRequest).body, adminId(req));
  if ('errors' in result) return validationError(res, result.errors, result.conflict ? 409 : 400);
  if ('problem' in result) return notFound(res);
  res.status(201).json({ success: true, message: 'Promo code created', promoCode: result.promoCode });
};

// PUT /api/v1/admin/promo-codes/:id   Orders already placed with it don't change.
export const updatePromoCode = async (req: Request, res: Reply<SavePromoCodeResponse>) => {
  const { params, body } = validated(req, updatePromoCodeRequest);
  const result = await updatePromo(params.id, body, adminId(req));
  if ('errors' in result) return validationError(res, result.errors, result.conflict ? 409 : 400);
  if ('problem' in result) return notFound(res);
  res.json({ success: true, message: 'Promo code saved', promoCode: result.promoCode });
};

// PATCH /api/v1/admin/promo-codes/:id/status   body: { enabled }
export const setPromoCodeStatus = async (req: Request, res: Reply<SavePromoCodeResponse>) => {
  const { params, body } = validated(req, promoCodeStatusRequest);
  const promoCode = await setPromoEnabled(params.id, body.enabled, adminId(req));
  if (!promoCode) return notFound(res);
  res.json({ success: true, message: body.enabled ? 'Promo code switched on' : 'Promo code switched off', promoCode });
};

// DELETE /api/v1/admin/promo-codes/:id   Only while no order has it: the history of used codes is kept.
export const deletePromoCode = async (req: Request, res: Reply<ApiMessage>) => {
  const result = await deletePromo(validated(req, promoCodeRequest).params.id);
  if (result === 'not_found') return notFound(res);
  if (result === 'used') return fail(res, 409, 'CONFLICT', 'Orders were placed with this code, so it can’t be deleted. You can switch it off instead.');
  res.json({ success: true, message: 'Promo code deleted' });
};

// GET /api/v1/admin/promo-codes/:id/analytics?page=&limit=   The orders placed with it, newest first, and their sums.
export const getPromoCodeAnalytics = async (req: Request, res: Reply<PromoCodeAnalyticsResponse>) => {
  const { params, query } = validated(req, promoCodeAnalyticsRequest);
  const promoCode = await findPromo(params.id);
  if (!promoCode) return notFound(res);
  const { stats, usages } = await promoAnalytics(params.id, skipFor(query), query.limit);
  res.json({ success: true, promoCode, stats, usages, total: stats.orders, page: query.page, pages: Math.max(1, Math.ceil(stats.orders / query.limit)) });
};
