import { Router } from 'express';
import { getMyOrders, getMyProduct, getMyProducts, getOverview, updateShop } from '../controllers/sellerController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import {
  listSellerOrdersRequest,
  listSellerProductsRequest,
  sellerProductRequest,
  updateShopRequest,
} from '../validators/sellerValidator.ts';

// Seller Center API: signed-in sellers only (pending ones too, so they can see their status).
// Adding / editing products goes through /api/products, which also requires an approved shop.
const router = Router();

router.use(authMiddleware, authorize('seller'));

router.get('/overview', getOverview);
router.put('/shop', validateRequest(updateShopRequest), updateShop);
router.get('/products', validateRequest(listSellerProductsRequest), getMyProducts);
router.get('/products/:id', validateRequest(sellerProductRequest), getMyProduct);
router.get('/orders', validateRequest(listSellerOrdersRequest), getMyOrders);

export default router;
