import { Router } from 'express';
import { answerMyCancelRequest, cancelMyPart, getMyInventoryTransactions } from '../controllers/cancellationController.ts';
import {
  getAlertProducts,
  getInventoryAlert,
  getInventoryAlerts,
  getInventoryAlertSummary,
  readAllInventoryAlerts,
  readInventoryAlert,
  updateLowStockThreshold,
} from '../controllers/inventoryAlertController.ts';
import {
  deleteShopPhoto,
  getMyProduct,
  getMyProducts,
  getOverview,
  getShopStats,
  saveShopPhoto,
  updateShop,
} from '../controllers/sellerController.ts';
import {
  getSellerOrder,
  getSellerOrderHistory,
  getSellerOrderNotes,
  getSellerOrders,
  getSellerOrderStats,
  updateSellerOrder,
} from '../controllers/sellerOrderController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { sellerOrderLimiter, shopWriteLimiter, stockThresholdLimiter } from '../middleware/rateLimitMiddleware.ts';
import { requireApprovedSeller } from '../middleware/sellerMiddleware.ts';
import { shopPhotoUpload } from '../middleware/uploadMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { answerCancelRequestRequest, cancelSellerOrderRequest, listInventoryTransactionsRequest } from '../validators/cancellationValidator.ts';
import {
  inventoryAlertRequest,
  listAlertProductsRequest,
  listInventoryAlertsRequest,
  updateLowStockThresholdRequest,
} from '../validators/inventoryAlertValidator.ts';
import {
  listSellerNotesRequest,
  listSellerOrdersRequest,
  listSellerProductsRequest,
  sellerOrderRequest,
  sellerProductRequest,
  shopPhotoRequest,
  updateSellerOrderRequest,
  updateShopRequest,
} from '../validators/sellerValidator.ts';

import {
  getAnalyticsFinancials,
  getAnalyticsOrders,
  getAnalyticsOverview,
  getAnalyticsRecentOrders,
  getAnalyticsSales,
  getAnalyticsTopProducts,
} from '../controllers/sellerAnalyticsController.ts';
import { analyticsRequest, topProductsRequest } from '../validators/sellerAnalyticsValidator.ts';

// Seller Center API: signed-in sellers only (pending ones too, so they can see their status).
// Adding / editing products goes through /api/products, which also requires an approved shop.
const router = Router();

router.use(authMiddleware, authorize('seller'));

router.get('/overview', getOverview);
router.get('/shop/stats', getShopStats);
router.put('/shop/photos/:photo', shopWriteLimiter, shopPhotoUpload, validateRequest(shopPhotoRequest), saveShopPhoto);
router.delete('/shop/photos/:photo', shopWriteLimiter, validateRequest(shopPhotoRequest), deleteShopPhoto);
router.put('/shop', shopWriteLimiter, validateRequest(updateShopRequest), updateShop);
router.get('/products', validateRequest(listSellerProductsRequest), getMyProducts);
router.get('/products/:id', validateRequest(sellerProductRequest), getMyProduct);
router.patch(
  '/products/:id/low-stock-threshold',
  stockThresholdLimiter,
  requireApprovedSeller,
  validateRequest(updateLowStockThresholdRequest),
  updateLowStockThreshold,
);

// Low-stock and sold-out alerts (docs/INVENTORY_ALERTS.md). The fixed paths go before '/:id'.
router.get('/inventory-alerts', validateRequest(listInventoryAlertsRequest), getInventoryAlerts);
router.get('/inventory-alerts/summary', getInventoryAlertSummary);
router.get('/inventory-alerts/products', validateRequest(listAlertProductsRequest), getAlertProducts);
router.patch('/inventory-alerts/read-all', readAllInventoryAlerts);
router.get('/inventory-alerts/:id', validateRequest(inventoryAlertRequest), getInventoryAlert);
router.patch('/inventory-alerts/:id/read', validateRequest(inventoryAlertRequest), readInventoryAlert);

// A seller reaches only their own part of an order, so the order's id is all that is needed.
router.get('/orders', validateRequest(listSellerOrdersRequest), getSellerOrders);
// Before '/orders/:id', so "stats" isn't read as an order id.
router.get('/orders/stats', getSellerOrderStats);
router.get('/orders/:id', validateRequest(sellerOrderRequest), getSellerOrder);
router.get('/orders/:id/history', validateRequest(sellerOrderRequest), getSellerOrderHistory);
router.patch('/orders/:id/status', sellerOrderLimiter, validateRequest(updateSellerOrderRequest), updateSellerOrder);
router.post('/orders/:id/cancel', sellerOrderLimiter, validateRequest(cancelSellerOrderRequest), cancelMyPart);
router.post('/orders/:id/cancellation-request', sellerOrderLimiter, validateRequest(answerCancelRequestRequest), answerMyCancelRequest);
// Store analytics (docs/SELLER_ANALYTICS.md): always the signed-in seller's own shop.
router.get('/analytics/overview', validateRequest(analyticsRequest), getAnalyticsOverview);
router.get('/analytics/sales', validateRequest(analyticsRequest), getAnalyticsSales);
router.get('/analytics/orders', validateRequest(analyticsRequest), getAnalyticsOrders);
router.get('/analytics/financial-breakdown', validateRequest(analyticsRequest), getAnalyticsFinancials);
router.get('/analytics/top-products', validateRequest(topProductsRequest), getAnalyticsTopProducts);
router.get('/analytics/recent-orders', validateRequest(analyticsRequest), getAnalyticsRecentOrders);
router.get('/order-notes', validateRequest(listSellerNotesRequest), getSellerOrderNotes);
router.get('/inventory/transactions', validateRequest(listInventoryTransactionsRequest), getMyInventoryTransactions);

export default router;
