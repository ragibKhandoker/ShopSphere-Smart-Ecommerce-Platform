import { Router } from 'express';
import { createBanner, getBanners } from '../controllers/bannerController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { createBannerRequest, listBannersRequest } from '../validators/contentValidator.ts';

const router = Router();

// Anyone sees the banners; only admins add them.
router
  .route('/')
  .get(validateRequest(listBannersRequest), getBanners)
  .post(authMiddleware, authorize('admin'), validateRequest(createBannerRequest), createBanner);

export default router;
