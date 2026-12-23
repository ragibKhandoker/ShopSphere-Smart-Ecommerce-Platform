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
import { checkDuplicates } from '../controllers/copiedPhotoController.ts';
import { getPriceHistory } from '../controllers/priceAnomalyController.ts';
import { getProductLinkPreview } from '../controllers/productShareController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { photoCheckLimiter, productWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { requireApprovedSeller } from '../middleware/sellerMiddleware.ts';
import { photoCheckUpload, productImageUpload } from '../middleware/uploadMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import {
  createProductRequest,
  listProductsRequest,
  productPageRequest,
  productRequest,
  suggestionsRequest,
  updateProductRequest,
} from '../validators/productValidator.ts';
import { checkPhotoRequest } from '../validators/copiedPhotoValidator.ts';
import { priceHistoryRequest } from '../validators/priceAnomalyValidator.ts';

const router = Router();

// Changing products needs a signed-in admin, or a seller whose shop is approved.
// Photo files (multipart/form-data) are accepted from admins only; sellers send a photo link.
const canManage = [productWriteLimiter, authMiddleware, authorize('admin', 'seller'), requireApprovedSeller];

router
  .route('/')
  .get(validateRequest(listProductsRequest), getProducts)
  .post(...canManage, productImageUpload, validateRequest(createProductRequest), createProduct);
router.get('/brands', getBrands);
// Checks one photo (a file from admins, a link from sellers) against the catalogue before it is saved
// (docs/COPIED_PHOTOS.md). Sellers only ever learn about matches among their own listings.
router.post(
  '/images/check-duplicates',
  photoCheckLimiter,
  authMiddleware,
  authorize('admin', 'seller'),
  requireApprovedSeller,
  photoCheckUpload,
  validateRequest(checkPhotoRequest),
  checkDuplicates,
);
router.get('/search-suggestions', validateRequest(suggestionsRequest), getSearchSuggestions);
// The page social networks read when a product link is shared (docs/PRODUCT_SHARING.md).
// A product's price changes: its seller and admins only (docs/PRICE_ANOMALY.md).
router.get('/:id/price-history', authMiddleware, authorize('admin', 'seller'), validateRequest(priceHistoryRequest), getPriceHistory);
router.get('/:id/link-preview', validateRequest(productPageRequest), getProductLinkPreview);
router
  .route('/:id')
  .get(validateRequest(productPageRequest), getProductById)
  .put(...canManage, productImageUpload, validateRequest(updateProductRequest), updateProduct)
  // The same partial update under the method its spec names (docs/LISTING_MODERATION.md): every field is optional.
  .patch(...canManage, productImageUpload, validateRequest(updateProductRequest), updateProduct)
  .delete(...canManage, validateRequest(productRequest), deleteProduct);

export default router;
