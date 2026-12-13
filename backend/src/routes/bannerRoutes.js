import { Router } from 'express';
import { createBanner, getBanners } from '../controllers/bannerController.ts';

const router = Router();

router.route('/').get(getBanners).post(createBanner);

export default router;
