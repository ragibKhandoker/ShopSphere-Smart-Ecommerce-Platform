import { Router } from 'express';
import { getProduct, getProductSettings, listProducts } from '../controllers/adminProductController.ts';
import { block, getUserById, getUsers, getUserStats, remove, unblock } from '../controllers/adminUserController.ts';
import { getAdminBrands, getBrandForAdmin } from '../controllers/adminBrandController.ts';
import { listSellers, reviewSeller } from '../controllers/adminSellerController.ts';
import { getCommission, updateCommission, updateSellerCommission } from '../controllers/commissionController.ts';
import { updateCommissionRequest, updateSellerCommissionRequest } from '../validators/commissionValidator.ts';
import {
  adminAnswerCancelRequest,
  adminCancelOrder,
  adminUpdateRefund,
  getCancellations,
  getCancelRequests,
  getInventoryTransactions,
} from '../controllers/cancellationController.ts';
import { adminAnswerReturn, adminUpdateReturnRefund, getReturns } from '../controllers/returnController.ts';
import { answerReturnRequest, listReturnsRequest, updateReturnRefundRequest } from '../validators/returnValidator.ts';
import {
  getDeliveries,
  getMessages,
  getOneMessage,
  getRecipientOptions,
  patchMessage,
  postCancel,
  postMessage,
  postPreviewRecipients,
  postRetryFailed,
  postSchedule,
  postSend,
  removeMessage,
} from '../controllers/adminMessageController.ts';
import { getConsentRecords, getConsentStats } from '../controllers/consentController.ts';
import { getAdminCategory, listAdminCategories } from '../controllers/categoryController.ts';
import { getReferralRules, getReferrals, getReferralStats, reviewReferral, updateReferralRules } from '../controllers/adminReferralController.ts';
import { getCouponSettings, listCoupons, updateCouponSettings } from '../controllers/couponController.ts';
import { getDashboardStats } from '../controllers/dashboardController.ts';
import { getEmailLogById, getEmailLogs, getEmailLogStats, retryEmail } from '../controllers/emailLogController.ts';
import {
  getAccountDeletion,
  getAccountDeletions,
  getAccountDeletionStats,
  retryAccountDeletion,
} from '../controllers/adminAccountDeletionController.ts';
import {
  createPromoCode,
  deletePromoCode,
  getPromoCode,
  getPromoCodeAnalytics,
  getPromoCodeOverview,
  listPromoCodes,
  setPromoCodeStatus,
  updatePromoCode,
} from '../controllers/promoCodeController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import {
  exportPlatformFailedSearches,
  exportPlatformProducts,
  getPlatformFailedSearches,
  getPlatformProductOverview,
  getPlatformProductViews,
  getPlatformWishlists,
} from '../controllers/discoveryAnalyticsController.ts';
import { discoveryExportRequest, discoveryOverviewRequest, failedSearchesRequest, productViewsRequest, wishlistAnalyticsRequest } from '../validators/sellerAnalyticsValidator.ts';
import { analyticsExportLimiter, messageReadLimiter, messageSendLimiter, messageWriteLimiter, sellerAnalyticsLimiter, deletionRetryLimiter, emailRetryLimiter, orderCancelLimiter, userStatusLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { blockUserRequest, listUsersRequest, userRequest } from '../validators/adminUserValidator.ts';
import { listConsentRequest } from '../validators/consentValidator.ts';
import {
  createMessageRequest,
  listDeliveriesRequest,
  listMessagesRequest,
  messageIdRequest,
  previewRecipientsRequest,
  scheduleMessageRequest,
  searchRecipientsRequest,
  sendMessageRequest,
  updateMessageRequest,
} from '../validators/adminMessageValidator.ts';
import {
  adminAnswerCancelRequestRequest,
  adminCancelOrderRequest,
  listCancellationsRequest,
  listCancelRequestsRequest,
  listInventoryTransactionsRequest,
  updateRefundRequest,
} from '../validators/cancellationValidator.ts';
import { brandRequest, listAdminBrandsRequest } from '../validators/brandValidator.ts';
import { categoryRequest } from '../validators/categoryValidator.ts';
import { couponSettingsRequest, listCouponsRequest } from '../validators/couponValidator.ts';
import { dashboardStatsRequest } from '../validators/dashboardValidator.ts';
import { emailLogRequest, listEmailLogsRequest } from '../validators/emailLogValidator.ts';
import { deletionRequest, listDeletionsRequest } from '../validators/accountDataValidator.ts';
import { listAdminProductsRequest, productRequest } from '../validators/productValidator.ts';
import {
  createPromoCodeRequest,
  listPromoCodesRequest,
  promoCodeAnalyticsRequest,
  promoCodeRequest,
  promoCodeStatusRequest,
  updatePromoCodeRequest,
} from '../validators/promoCodeValidator.ts';
import { listReferralsRequest, referralSettingsRequest, reviewReferralRequest } from '../validators/referralValidator.ts';
import { listSellersRequest, reviewSellerRequest } from '../validators/sellerValidator.ts';

// Admin-only API. The check runs here on the server for every request,
// so hiding the page in the frontend is never the only protection.
const router = Router();

router.use(authMiddleware, authorize('admin'));

router.get('/dashboard/stats', validateRequest(dashboardStatsRequest), getDashboardStats);
// Accounts: list, statistics (before '/:id'), one account, block and unblock.
// Cookie consent: totals and anonymous records (docs/COOKIE_CONSENT.md).
router.get('/consent', validateRequest(listConsentRequest), getConsentRecords);
router.get('/consent/stats', getConsentStats);
router.get('/users', validateRequest(listUsersRequest), getUsers);
router.get('/users/stats', getUserStats);
router.get('/users/:id', validateRequest(userRequest), getUserById);
router.patch('/users/:id/block', userStatusLimiter, validateRequest(blockUserRequest), block);
router.patch('/users/:id/unblock', userStatusLimiter, validateRequest(userRequest), unblock);
router.delete('/users/:id', userStatusLimiter, validateRequest(userRequest), remove);
router.get('/sellers', validateRequest(listSellersRequest), listSellers);
router.patch('/sellers/:id/status', validateRequest(reviewSellerRequest), reviewSeller);
// Platform commission (docs/SELLER_ANALYTICS.md): new orders record the rate that applies.
router.route('/commission').get(getCommission).put(validateRequest(updateCommissionRequest), updateCommission);
router.patch('/sellers/:id/commission', validateRequest(updateSellerCommissionRequest), updateSellerCommission);
router.get('/product-settings', getProductSettings);
router.get('/products', validateRequest(listAdminProductsRequest), listProducts);
router.get('/products/:id', validateRequest(productRequest), getProduct);
router.get('/categories', listAdminCategories);
router.get('/categories/:id', validateRequest(categoryRequest), getAdminCategory);
// Brands, inactive ones too. Changing them: /api/v1/brands (docs/BRANDS.md).
router.get('/brands', validateRequest(listAdminBrandsRequest), getAdminBrands);
router.get('/brands/:id', validateRequest(brandRequest), getBrandForAdmin);
// Refer a friend (docs/REFERRALS.md).
router.get('/referrals', validateRequest(listReferralsRequest), getReferrals);
router.get('/referrals/stats', getReferralStats);
router.route('/referrals/settings').get(getReferralRules).put(validateRequest(referralSettingsRequest), updateReferralRules);
router.patch('/referrals/:id', validateRequest(reviewReferralRequest), reviewReferral);

// Welcome coupons, then the codes that admins make themselves (docs/COUPONS.md).
router.get('/coupons', validateRequest(listCouponsRequest), listCoupons);
router.route('/coupons/settings').get(getCouponSettings).put(validateRequest(couponSettingsRequest), updateCouponSettings);
router
  .route('/promo-codes')
  .get(validateRequest(listPromoCodesRequest), listPromoCodes)
  .post(validateRequest(createPromoCodeRequest), createPromoCode);
// Before '/promo-codes/:id', so "analytics" isn't read as an id.
router.get('/promo-codes/analytics', getPromoCodeOverview);
router
  .route('/promo-codes/:id')
  .get(validateRequest(promoCodeRequest), getPromoCode)
  .put(validateRequest(updatePromoCodeRequest), updatePromoCode)
  .delete(validateRequest(promoCodeRequest), deletePromoCode);
router.patch('/promo-codes/:id/status', validateRequest(promoCodeStatusRequest), setPromoCodeStatus);
router.get('/promo-codes/:id/analytics', validateRequest(promoCodeAnalyticsRequest), getPromoCodeAnalytics);

// Product analytics (docs/PRODUCT_DISCOVERY_ANALYTICS.md): platform-wide failed searches, most viewed and most
// wishlisted products. Admins only (the role check above); sellers see only their own shop's under /api/v1/seller.
router.use('/analytics', sellerAnalyticsLimiter);
router.get('/analytics/product-overview', validateRequest(discoveryOverviewRequest), getPlatformProductOverview);
router.get('/analytics/failed-searches', validateRequest(failedSearchesRequest), getPlatformFailedSearches);
router.get('/analytics/failed-searches/export', analyticsExportLimiter, validateRequest(failedSearchesRequest), exportPlatformFailedSearches);
router.get('/analytics/most-viewed', validateRequest(productViewsRequest), getPlatformProductViews);
router.get('/analytics/most-wishlisted', validateRequest(wishlistAnalyticsRequest), getPlatformWishlists);
router.get('/analytics/product-export', analyticsExportLimiter, validateRequest(discoveryExportRequest), exportPlatformProducts);

// Admin Messages: an in-app notification and/or an email to chosen accounts, now or later (docs/ADMIN_MESSAGES.md).
// Fixed paths before '/messages/:id', so "recipients" isn't read as an id.
router.get('/messages', validateRequest(listMessagesRequest), getMessages);
router.post('/messages', messageWriteLimiter, validateRequest(createMessageRequest), postMessage);
router.post('/messages/preview-recipients', messageReadLimiter, validateRequest(previewRecipientsRequest), postPreviewRecipients);
router.get('/messages/recipients', messageReadLimiter, validateRequest(searchRecipientsRequest), getRecipientOptions);
router.get('/messages/:id', validateRequest(messageIdRequest), getOneMessage);
router.patch('/messages/:id', messageWriteLimiter, validateRequest(updateMessageRequest), patchMessage);
router.delete('/messages/:id', messageWriteLimiter, validateRequest(messageIdRequest), removeMessage);
router.get('/messages/:id/deliveries', validateRequest(listDeliveriesRequest), getDeliveries);
router.post('/messages/:id/send', messageSendLimiter, validateRequest(sendMessageRequest), postSend);
router.post('/messages/:id/schedule', messageSendLimiter, validateRequest(scheduleMessageRequest), postSchedule);
router.post('/messages/:id/cancel', messageWriteLimiter, validateRequest(messageIdRequest), postCancel);
router.post('/messages/:id/retry-failed', messageSendLimiter, validateRequest(messageIdRequest), postRetryFailed);

// The email log: how each queued email's delivery went, and sending a failed one again (docs/EMAIL.md).
router.get('/email-logs', validateRequest(listEmailLogsRequest), getEmailLogs);
// Before '/email-logs/:id', so "statistics" isn't read as an id.
router.get('/email-logs/statistics', getEmailLogStats);
router.get('/email-logs/:id', validateRequest(emailLogRequest), getEmailLogById);
router.post('/email-logs/:id/retry', emailRetryLimiter, validateRequest(emailLogRequest), retryEmail);

// Closed accounts and their deletion (docs/ACCOUNT_DATA.md). Nothing deleted can be restored from here.
router.get('/account-deletions', validateRequest(listDeletionsRequest), getAccountDeletions);
// Before '/account-deletions/:id', so "stats" isn't read as an id.
router.get('/account-deletions/stats', getAccountDeletionStats);
router.get('/account-deletions/:id', validateRequest(deletionRequest), getAccountDeletion);
router.post('/account-deletions/:id/retry', deletionRetryLimiter, validateRequest(deletionRequest), retryAccountDeletion);

// Cancelling orders, refunds and stock movements (docs/CANCELLATIONS.md). The orders themselves: /api/v1/orders.
router.post('/orders/:id/cancel', orderCancelLimiter, validateRequest(adminCancelOrderRequest), adminCancelOrder);
router.post('/orders/:id/cancellation-request', validateRequest(adminAnswerCancelRequestRequest), adminAnswerCancelRequest);
router.patch('/orders/:id/cancellations/:cancellationId/refund', validateRequest(updateRefundRequest), adminUpdateRefund);
router.get('/cancellations', validateRequest(listCancellationsRequest), getCancellations);
router.get('/cancellation-requests', validateRequest(listCancelRequestsRequest), getCancelRequests);
// Returns (docs/RETURNS.md): ShopSphere decides for its own products and can step in for any; it sends every refund.
router.patch('/orders/:id/returns/:returnId', validateRequest(answerReturnRequest), adminAnswerReturn);
router.patch('/orders/:id/returns/:returnId/refund', validateRequest(updateReturnRefundRequest), adminUpdateReturnRefund);
router.get('/returns', validateRequest(listReturnsRequest), getReturns);
router.get('/inventory/transactions', validateRequest(listInventoryTransactionsRequest), getInventoryTransactions);

export default router;
