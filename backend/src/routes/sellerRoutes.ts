import { Router } from 'express';
import { getMyOrders, getMyProduct, getMyProducts, getOverview, updateShop } from '../controllers/sellerController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.js';

// Seller Center API: signed-in sellers only (pending ones too, so they can see their status).
// Adding / editing products goes through /api/products, which also requires an approved shop.
const router = Router();

router.use(authMiddleware, authorize('seller'));

router.get('/overview', getOverview);
router.put('/shop', updateShop);
router.get('/products', getMyProducts);
router.get('/products/:id', getMyProduct);
router.get('/orders', getMyOrders);

export default router;
