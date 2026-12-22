import { Router } from 'express';
import { createBrand, deleteBrand, updateBrand, updateBrandStatus } from '../controllers/adminBrandController.ts';
import { getBrandBySlug, getBrandProducts, getBrands, searchBrands } from '../controllers/brandController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { brandWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { brandImageUpload } from '../middleware/uploadMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import {
  brandBySlugRequest,
  brandProductsRequest,
  brandStatusRequest,
  createBrandRequest,
  deleteBrandRequest,
  listBrandsRequest,
  searchBrandsRequest,
  updateBrandRequest,
} from '../validators/brandValidator.ts';

const router = Router();

// Anyone can browse the active brands; only admins change them. The admin's own list: /api/v1/admin/brands.
const adminOnly = [brandWriteLimiter, authMiddleware, authorize('admin')];

router
  .route('/')
  .get(validateRequest(listBrandsRequest), getBrands)
  .post(...adminOnly, brandImageUpload, validateRequest(createBrandRequest), createBrand);
// Before '/:slug', so "search" isn't read as a brand.
router.get('/search', validateRequest(searchBrandsRequest), searchBrands);
router.get('/:slug', validateRequest(brandBySlugRequest), getBrandBySlug);
router.get('/:slug/products', validateRequest(brandProductsRequest), getBrandProducts);
router
  .route('/:id')
  .put(...adminOnly, brandImageUpload, validateRequest(updateBrandRequest), updateBrand)
  .delete(...adminOnly, validateRequest(deleteBrandRequest), deleteBrand);
router.patch('/:id/status', ...adminOnly, validateRequest(brandStatusRequest), updateBrandStatus);

export default router;
