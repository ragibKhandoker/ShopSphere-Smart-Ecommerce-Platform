import { Router } from 'express';
import {
  createCategory,
  deleteCategory,
  getCategories,
  getCategory,
  getCategoryBySlug,
  getCategoryChildren,
  getCategoryProducts,
  getCategoryProductsBySlug,
  getCategoryTree,
  updateCategory,
  updateCategoryStatus,
} from '../controllers/categoryController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { categoryWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { categoryImageUpload } from '../middleware/uploadMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import {
  categoryBySlugRequest,
  categoryProductsBySlugRequest,
  categoryProductsRequest,
  categoryRequest,
  categoryStatusRequest,
  createCategoryRequest,
  deleteCategoryRequest,
  updateCategoryRequest,
} from '../validators/categoryValidator.ts';

const router = Router();

// Anyone can browse the active categories; only admins change them.
const adminOnly = [categoryWriteLimiter, authMiddleware, authorize('admin')];

router
  .route('/')
  .get(getCategories)
  .post(...adminOnly, categoryImageUpload, validateRequest(createCategoryRequest), createCategory);
router.get('/tree', getCategoryTree);
router.get('/slug/:slug', validateRequest(categoryBySlugRequest), getCategoryBySlug);
router.get('/slug/:slug/products', validateRequest(categoryProductsBySlugRequest), getCategoryProductsBySlug);
router
  .route('/:id')
  .get(validateRequest(categoryRequest), getCategory)
  .put(...adminOnly, categoryImageUpload, validateRequest(updateCategoryRequest), updateCategory)
  .delete(...adminOnly, validateRequest(deleteCategoryRequest), deleteCategory);
router.patch('/:id/status', ...adminOnly, validateRequest(categoryStatusRequest), updateCategoryStatus);
router.get('/:id/children', validateRequest(categoryRequest), getCategoryChildren);
router.get('/:id/products', validateRequest(categoryProductsRequest), getCategoryProducts);

export default router;
