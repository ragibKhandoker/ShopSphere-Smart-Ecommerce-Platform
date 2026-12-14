import { Router } from 'express';
import { answerMyCancelRequest, cancelMyPart, getMyInventoryTransactions } from '../controllers/cancellationController.ts';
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
import { sellerOrderLimiter, shopWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { shopPhotoUpload } from '../middleware/uploadMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { answerCancelRequestRequest, cancelSellerOrderRequest, listInventoryTransactionsRequest } from '../validators/cancellationValidator.ts';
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

// A seller reaches only their own part of an order, so the order's id is all that is needed.
router.get('/orders', validateRequest(listSellerOrdersRequest), getSellerOrders);
// Before '/orders/:id', so "stats" isn't read as an order id.
router.get('/orders/stats', getSellerOrderStats);
router.get('/orders/:id', validateRequest(sellerOrderRequest), getSellerOrder);
router.get('/orders/:id/history', validateRequest(sellerOrderRequest), getSellerOrderHistory);
router.patch('/orders/:id/status', sellerOrderLimiter, validateRequest(updateSellerOrderRequest), updateSellerOrder);
router.post('/orders/:id/cancel', sellerOrderLimiter, validateRequest(cancelSellerOrderRequest), cancelMyPart);
router.post('/orders/:id/cancellation-request', sellerOrderLimiter, validateRequest(answerCancelRequestRequest), answerMyCancelRequest);
router.get('/order-notes', validateRequest(listSellerNotesRequest), getSellerOrderNotes);
router.get('/inventory/transactions', validateRequest(listInventoryTransactionsRequest), getMyInventoryTransactions);

export default router;
