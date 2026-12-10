import { Router } from 'express';
import {
  getAllOrders,
  getMyOrders,
  getOrderById,
  placeOrder,
  updateOrderStatus,
} from '../controllers/orderController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.js';

// Every order route needs a signed-in user.
const router = Router();

router.use(authMiddleware);

router.route('/').post(placeOrder).get(authorize('admin'), getAllOrders);
// Before '/:id', so "my-orders" isn't read as an order id.
router.get('/my-orders', getMyOrders);
router.get('/:id', getOrderById);
router.patch('/:id/status', authorize('admin'), updateOrderStatus);

export default router;
