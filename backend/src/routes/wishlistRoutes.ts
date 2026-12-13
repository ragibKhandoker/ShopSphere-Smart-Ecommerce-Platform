import { Router } from 'express';
import {
  addToWishlist,
  checkWishlist,
  emptyWishlist,
  getWishlist,
  getWishlistCount,
  getWishlistIds,
  mergeWishlist,
  removeFromWishlist,
} from '../controllers/wishlistController.ts';
import { authMiddleware } from '../middleware/authMiddleware.ts';
import { wishlistWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import {
  addToWishlistRequest,
  listWishlistRequest,
  mergeWishlistRequest,
  savedProductRequest,
} from '../validators/wishlistValidator.ts';

// Every wishlist route needs a signed-in user, and only ever touches that user's wishlist.
const router = Router();

router.use(authMiddleware);

router.get('/', validateRequest(listWishlistRequest), getWishlist);
router.get('/ids', getWishlistIds);
router.get('/count', getWishlistCount);
router.get('/check/:productId', validateRequest(savedProductRequest), checkWishlist);
router.post('/add', wishlistWriteLimiter, validateRequest(addToWishlistRequest), addToWishlist);
router.post('/merge', wishlistWriteLimiter, validateRequest(mergeWishlistRequest), mergeWishlist);
router.delete('/remove/:productId', wishlistWriteLimiter, validateRequest(savedProductRequest), removeFromWishlist);
router.delete('/clear', wishlistWriteLimiter, emptyWishlist);

export default router;
