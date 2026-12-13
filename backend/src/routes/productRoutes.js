import { Router } from 'express';
import {
  createProduct,
  deleteProduct,
  getBrands,
  getProductById,
  getProducts,
  updateProduct,
} from '../controllers/productController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { productWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { requireApprovedSeller } from '../middleware/sellerMiddleware.ts';
import { productImageUpload } from '../middleware/uploadMiddleware.ts';

const router = Router();

// Changing products needs a signed-in admin, or a seller whose shop is approved.
// Photo files (multipart/form-data) are accepted from admins only; sellers send a photo link.
const canManage = [productWriteLimiter, authMiddleware, authorize('admin', 'seller'), requireApprovedSeller];

router.route('/').get(getProducts).post(...canManage, productImageUpload, createProduct);
router.get('/brands', getBrands);
router
  .route('/:id')
  .get(getProductById)
  .put(...canManage, productImageUpload, updateProduct)
  .delete(...canManage, deleteProduct);

export default router;
