import { Router } from 'express';
import {
  deleteShopPhoto,
  getMyOrders,
  getMyProduct,
  getMyProducts,
  getOverview,
  getShopStats,
  saveShopPhoto,
  updateShop,
} from '../controllers/sellerController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { shopWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { shopPhotoUpload } from '../middleware/uploadMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import {
  listSellerOrdersRequest,
  listSellerProductsRequest,
  sellerProductRequest,
  shopPhotoRequest,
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
router.get('/orders', validateRequest(listSellerOrdersRequest), getMyOrders);

export default router;
