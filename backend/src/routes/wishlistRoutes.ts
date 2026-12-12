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
import { authMiddleware } from '../middleware/authMiddleware.js';
import { wishlistWriteLimiter } from '../middleware/rateLimitMiddleware.ts';

// Every wishlist route needs a signed-in user, and only ever touches that user's wishlist.
const router = Router();

router.use(authMiddleware);

router.get('/', getWishlist);
router.get('/ids', getWishlistIds);
router.get('/count', getWishlistCount);
router.get('/check/:productId', checkWishlist);
router.post('/add', wishlistWriteLimiter, addToWishlist);
router.post('/merge', wishlistWriteLimiter, mergeWishlist);
router.delete('/remove/:productId', wishlistWriteLimiter, removeFromWishlist);
router.delete('/clear', wishlistWriteLimiter, emptyWishlist);

export default router;
