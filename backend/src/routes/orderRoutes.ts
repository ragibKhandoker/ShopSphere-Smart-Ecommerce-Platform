import { Router } from 'express';
import { cancelOrder, getCancellationHistory, getMyCancellations, requestCancellation } from '../controllers/cancellationController.ts';
import {
  confirmPayment,
  getAllOrders,
  getMyOrders,
  getOrderById,
  placeOrder,
  updateOrderStatus,
} from '../controllers/orderController.ts';
import { createReturn } from '../controllers/returnController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { orderCancelLimiter, orderPlaceLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { askToCancelRequest, cancelOrderRequest, myCancellationsRequest } from '../validators/cancellationValidator.ts';
import { requestReturnRequest } from '../validators/returnValidator.ts';
import {
  confirmPaymentRequest,
  listOrdersRequest,
  myOrdersRequest,
  orderRequest,
  placeOrderRequest,
  updateOrderStatusRequest,
} from '../validators/orderValidator.ts';

// Every order route needs a signed-in user.
const router = Router();

router.use(authMiddleware);

router
  .route('/')
  .post(orderPlaceLimiter, validateRequest(placeOrderRequest), placeOrder)
  .get(authorize('admin'), validateRequest(listOrdersRequest), getAllOrders);
// Before '/:id', so these names aren't read as an order id.
router.get('/my-orders', validateRequest(myOrdersRequest), getMyOrders);
router.get('/my-cancellations', validateRequest(myCancellationsRequest), getMyCancellations);
router.get('/:id', validateRequest(orderRequest), getOrderById);
// The customer's own orders only, whoever is signed in; admins cancel with /api/v1/admin/orders.
router.post('/:id/cancel', orderCancelLimiter, validateRequest(cancelOrderRequest), cancelOrder);
router.post('/:id/cancellation-requests', orderCancelLimiter, validateRequest(askToCancelRequest), requestCancellation);
router.get('/:id/cancellation-history', validateRequest(orderRequest), getCancellationHistory);
// Returning delivered items (docs/RETURNS.md): the customer's own orders only.
router.post('/:id/returns', orderCancelLimiter, validateRequest(requestReturnRequest), createReturn);
router.patch('/:id/status', authorize('admin'), validateRequest(updateOrderStatusRequest), updateOrderStatus);
router.patch('/:id/payment', authorize('admin'), validateRequest(confirmPaymentRequest), confirmPayment);

export default router;
