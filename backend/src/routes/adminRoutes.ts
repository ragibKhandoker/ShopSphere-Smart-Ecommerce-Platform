import { Router } from 'express';
import { getProduct, getProductSettings, listProducts } from '../controllers/adminProductController.ts';
import { listSellers, reviewSeller } from '../controllers/adminSellerController.ts';
import { getAdminCategory, listAdminCategories } from '../controllers/categoryController.ts';
import { getCouponSettings, listCoupons, updateCouponSettings } from '../controllers/couponController.ts';
import { getDashboardStats } from '../controllers/dashboardController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.js';

// Admin-only API. The check runs here on the server for every request,
// so hiding the page in the frontend is never the only protection.
const router = Router();

router.use(authMiddleware, authorize('admin'));

router.get('/dashboard/stats', getDashboardStats);
router.get('/sellers', listSellers);
router.patch('/sellers/:id/status', reviewSeller);
router.get('/product-settings', getProductSettings);
router.get('/products', listProducts);
router.get('/products/:id', getProduct);
router.get('/categories', listAdminCategories);
router.get('/categories/:id', getAdminCategory);
router.get('/coupons', listCoupons);
router.route('/coupons/settings').get(getCouponSettings).put(updateCouponSettings);

export default router;
