import { Router } from 'express';
import {
  createCategory,
  deleteCategory,
  getCategories,
  getCategory,
  getCategoryChildren,
  getCategoryProducts,
  getCategoryTree,
  updateCategory,
  updateCategoryStatus,
} from '../controllers/categoryController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.js';
import { categoryWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { categoryImageUpload } from '../middleware/uploadMiddleware.ts';

const router = Router();

// Anyone can browse the active categories; only admins change them.
const adminOnly = [categoryWriteLimiter, authMiddleware, authorize('admin')];

router.route('/').get(getCategories).post(...adminOnly, categoryImageUpload, createCategory);
router.get('/tree', getCategoryTree);
router.get('/slug/:slug', getCategory);
router.get('/slug/:slug/products', getCategoryProducts);
router
  .route('/:id')
  .get(getCategory)
  .put(...adminOnly, categoryImageUpload, updateCategory)
  .delete(...adminOnly, deleteCategory);
router.patch('/:id/status', ...adminOnly, updateCategoryStatus);
router.get('/:id/children', getCategoryChildren);
router.get('/:id/products', getCategoryProducts);

export default router;
