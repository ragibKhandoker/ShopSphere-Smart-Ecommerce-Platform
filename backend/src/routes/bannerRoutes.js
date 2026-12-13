import { Router } from 'express';
import { createBanner, getBanners } from '../controllers/bannerController.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { createBannerRequest, listBannersRequest } from '../validators/contentValidator.ts';

const router = Router();

router.route('/').get(validateRequest(listBannersRequest), getBanners).post(validateRequest(createBannerRequest), createBanner);

export default router;
