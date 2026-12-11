import { Router } from 'express';
import {
  createProduct,
  deleteProduct,
  getBrands,
  getProductById,
  getProducts,
  updateProduct,
} from '../controllers/productController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.js';
import { requireApprovedSeller } from '../middleware/sellerMiddleware.ts';

const router = Router();

// Changing products needs a signed-in admin, or a seller whose shop is approved.
const canManage = [authMiddleware, authorize('admin', 'seller'), requireApprovedSeller];

router.route('/').get(getProducts).post(...canManage, createProduct);
router.get('/brands', getBrands);
router.route('/:id').get(getProductById).put(...canManage, updateProduct).delete(...canManage, deleteProduct);

export default router;
