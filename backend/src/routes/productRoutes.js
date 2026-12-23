import { Router } from 'express';
import {
  createProduct,
  deleteProduct,
  getBrands,
  getProductById,
  getProducts,
  getSearchSuggestions,
  updateProduct,
} from '../controllers/productController.ts';
import { getProductLinkPreview } from '../controllers/productShareController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { productWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { requireApprovedSeller } from '../middleware/sellerMiddleware.ts';
import { productImageUpload } from '../middleware/uploadMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import {
  createProductRequest,
  listProductsRequest,
  productPageRequest,
  productRequest,
  suggestionsRequest,
  updateProductRequest,
} from '../validators/productValidator.ts';

const router = Router();

// Changing products needs a signed-in admin, or a seller whose shop is approved.
// Photo files (multipart/form-data) are accepted from admins only; sellers send a photo link.
const canManage = [productWriteLimiter, authMiddleware, authorize('admin', 'seller'), requireApprovedSeller];

router
  .route('/')
  .get(validateRequest(listProductsRequest), getProducts)
  .post(...canManage, productImageUpload, validateRequest(createProductRequest), createProduct);
router.get('/brands', getBrands);
router.get('/search-suggestions', validateRequest(suggestionsRequest), getSearchSuggestions);
// The page social networks read when a product link is shared (docs/PRODUCT_SHARING.md).
router.get('/:id/link-preview', validateRequest(productPageRequest), getProductLinkPreview);
router
  .route('/:id')
  .get(validateRequest(productPageRequest), getProductById)
  .put(...canManage, productImageUpload, validateRequest(updateProductRequest), updateProduct)
  // The same partial update under the method its spec names (docs/LISTING_MODERATION.md): every field is optional.
  .patch(...canManage, productImageUpload, validateRequest(updateProductRequest), updateProduct)
  .delete(...canManage, validateRequest(productRequest), deleteProduct);

export default router;
