import { Router } from 'express';
import {
  createProduct,
  deleteProduct,
  getBrands,
  getProductById,
  getProducts,
  updateProduct,
} from '../controllers/productController.js';

const router = Router();

router.route('/').get(getProducts).post(createProduct);
router.get('/brands', getBrands);
router.route('/:id').get(getProductById).put(updateProduct).delete(deleteProduct);

export default router;
