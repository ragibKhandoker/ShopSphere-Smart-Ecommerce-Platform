import { Router } from 'express';
import {
  confirmPayment,
  getAllOrders,
  getMyOrders,
  getOrderById,
  placeOrder,
  updateOrderStatus,
} from '../controllers/orderController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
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
  .post(validateRequest(placeOrderRequest), placeOrder)
  .get(authorize('admin'), validateRequest(listOrdersRequest), getAllOrders);
// Before '/:id', so "my-orders" isn't read as an order id.
router.get('/my-orders', validateRequest(myOrdersRequest), getMyOrders);
router.get('/:id', validateRequest(orderRequest), getOrderById);
router.patch('/:id/status', authorize('admin'), validateRequest(updateOrderStatusRequest), updateOrderStatus);
router.patch('/:id/payment', authorize('admin'), validateRequest(confirmPaymentRequest), confirmPayment);

export default router;
