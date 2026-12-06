import { Router } from 'express';
import { createBanner, getBanners } from '../controllers/bannerController.js';

const router = Router();

router.route('/').get(getBanners).post(createBanner);

export default router;
