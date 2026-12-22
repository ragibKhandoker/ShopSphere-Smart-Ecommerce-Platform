import type {
  InventoryAlertListResponse,
  InventoryAlertProductListResponse,
  InventoryAlertResponse,
  InventoryAlertSummaryResponse,
  ReadAllInventoryAlertsResponse,
  ReadInventoryAlertResponse,
  UpdateLowStockThresholdResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import mongoose from 'mongoose';
import { validated } from '../middleware/validateMiddleware.ts';
import { audit } from '../services/auditLog.ts';
import { alertSummary, getAlert, listAlertProducts, listAlerts, readAlert, readAllAlerts, setLowStockThreshold } from '../services/inventoryAlerts.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import {
  inventoryAlertRequest,
  listAlertProductsRequest,
  listInventoryAlertsRequest,
  updateLowStockThresholdRequest,
} from '../validators/inventoryAlertValidator.ts';

// A seller's low-stock and sold-out alerts. The seller always comes from the verified JWT: somebody else's
// alerts and products look like ones that don't exist (404).

const sellerId = (req: Request) => new mongoose.Types.ObjectId((req as Request & { user: { id: string } }).user.id);
const alertNotFound = (res: Response) => fail(res, 404, 'NOT_FOUND', 'This alert no longer exists');

// GET /api/v1/seller/inventory-alerts?type=&status=&search=&page=&limit=   Every alert so far, newest first.
export const getInventoryAlerts = async (req: Request, res: Reply<InventoryAlertListResponse>) => {
  res.json({ success: true, ...(await listAlerts(sellerId(req), validated(req, listInventoryAlertsRequest).query)) });
};

// GET /api/v1/seller/inventory-alerts/summary
export const getInventoryAlertSummary = async (req: Request, res: Reply<InventoryAlertSummaryResponse>) => {
  res.json({ success: true, summary: await alertSummary(sellerId(req)) });
};

// GET /api/v1/seller/inventory-alerts/products?type=&search=&sort=&page=&limit=   What is low or sold out now.
export const getAlertProducts = async (req: Request, res: Reply<InventoryAlertProductListResponse>) => {
  res.json({ success: true, ...(await listAlertProducts(sellerId(req), validated(req, listAlertProductsRequest).query)) });
};

// GET /api/v1/seller/inventory-alerts/:id
export const getInventoryAlert = async (req: Request, res: Reply<InventoryAlertResponse>) => {
  const alert = await getAlert(sellerId(req), validated(req, inventoryAlertRequest).params.id);
  if (!alert) return alertNotFound(res);
  res.json({ success: true, alert });
};

// PATCH /api/v1/seller/inventory-alerts/:id/read
export const readInventoryAlert = async (req: Request, res: Reply<ReadInventoryAlertResponse>) => {
  const result = await readAlert(sellerId(req), validated(req, inventoryAlertRequest).params.id);
  if (!result) return alertNotFound(res);
  res.json({ success: true, ...result });
};

// PATCH /api/v1/seller/inventory-alerts/read-all
export const readAllInventoryAlerts = async (req: Request, res: Reply<ReadAllInventoryAlertsResponse>) => {
  res.json({ success: true, message: 'All inventory alerts are marked as read', ...(await readAllAlerts(sellerId(req))) });
};

// PATCH /api/v1/seller/products/:id/low-stock-threshold   body: { lowStockThreshold }
export const updateLowStockThreshold = async (req: Request, res: Reply<UpdateLowStockThresholdResponse>) => {
  const { params, body } = validated(req, updateLowStockThresholdRequest);
  const result = await setLowStockThreshold(sellerId(req), params.id, body.lowStockThreshold);
  if (!result) return fail(res, 404, 'PRODUCT_NOT_FOUND', 'Product not found');
  const { product, changed } = result;
  if (changed) {
    audit(req, {
      action: 'product.updated',
      category: 'business',
      description: `Low stock alert set to ${body.lowStockThreshold}: ${product.title}`,
      resourceType: 'product',
      resourceId: product.id,
      metadata: { title: product.title, fields: ['lowStockThreshold'], byRole: 'seller' },
    });
  }
  const message = body.lowStockThreshold ? `We’ll alert you when ${body.lowStockThreshold} or fewer are left` : 'We’ll alert you only when it’s sold out';
  res.json({ success: true, message, product });
};
