import { Router } from 'express';
import { getSitemap, getSitemapSection } from '../controllers/seoController.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { sitemapSectionRequest } from '../validators/seoValidator.ts';

// The website's sitemap (docs/SEO.md), at /api/v1/seo: public pages only, for everyone.
const router = Router();

router.get('/sitemap', getSitemap);
router.get('/sitemap/:section', validateRequest(sitemapSectionRequest), getSitemapSection);

export default router;
