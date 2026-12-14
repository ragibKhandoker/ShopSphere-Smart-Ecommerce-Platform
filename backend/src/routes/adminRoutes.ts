import { Router } from 'express';
import { getProduct, getProductSettings, listProducts } from '../controllers/adminProductController.ts';
import { listSellers, reviewSeller } from '../controllers/adminSellerController.ts';
import {
  adminAnswerCancelRequest,
  adminCancelOrder,
  adminUpdateRefund,
  getCancellations,
  getCancelRequests,
  getInventoryTransactions,
} from '../controllers/cancellationController.ts';
import { getAdminCategory, listAdminCategories } from '../controllers/categoryController.ts';
import { getCouponSettings, listCoupons, updateCouponSettings } from '../controllers/couponController.ts';
import { getDashboardStats } from '../controllers/dashboardController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import {
  adminAnswerCancelRequestRequest,
  adminCancelOrderRequest,
  listCancellationsRequest,
  listCancelRequestsRequest,
  listInventoryTransactionsRequest,
  updateRefundRequest,
} from '../validators/cancellationValidator.ts';
import { categoryRequest } from '../validators/categoryValidator.ts';
import { couponSettingsRequest, listCouponsRequest } from '../validators/couponValidator.ts';
import { dashboardStatsRequest } from '../validators/dashboardValidator.ts';
import { listAdminProductsRequest, productRequest } from '../validators/productValidator.ts';
import { listSellersRequest, reviewSellerRequest } from '../validators/sellerValidator.ts';

// Admin-only API. The check runs here on the server for every request,
// so hiding the page in the frontend is never the only protection.
const router = Router();

router.use(authMiddleware, authorize('admin'));

router.get('/dashboard/stats', validateRequest(dashboardStatsRequest), getDashboardStats);
router.get('/sellers', validateRequest(listSellersRequest), listSellers);
router.patch('/sellers/:id/status', validateRequest(reviewSellerRequest), reviewSeller);
router.get('/product-settings', getProductSettings);
router.get('/products', validateRequest(listAdminProductsRequest), listProducts);
router.get('/products/:id', validateRequest(productRequest), getProduct);
router.get('/categories', listAdminCategories);
router.get('/categories/:id', validateRequest(categoryRequest), getAdminCategory);
router.get('/coupons', validateRequest(listCouponsRequest), listCoupons);
router.route('/coupons/settings').get(getCouponSettings).put(validateRequest(couponSettingsRequest), updateCouponSettings);

// Cancelling orders, refunds and stock movements (docs/CANCELLATIONS.md). The orders themselves: /api/orders.
router.post('/orders/:id/cancel', validateRequest(adminCancelOrderRequest), adminCancelOrder);
router.post('/orders/:id/cancellation-request', validateRequest(adminAnswerCancelRequestRequest), adminAnswerCancelRequest);
router.patch('/orders/:id/cancellations/:cancellationId/refund', validateRequest(updateRefundRequest), adminUpdateRefund);
router.get('/cancellations', validateRequest(listCancellationsRequest), getCancellations);
router.get('/cancellation-requests', validateRequest(listCancelRequestsRequest), getCancelRequests);
router.get('/inventory/transactions', validateRequest(listInventoryTransactionsRequest), getInventoryTransactions);

export default router;
