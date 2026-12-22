import { Router } from 'express';
import {
  campaignAction,
  getCampaign,
  listCampaigns,
  listProductOptions,
  postCampaign,
  putCampaign,
  putCampaignBanner,
  removeCampaign,
} from '../controllers/adminCampaignController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { campaignWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { categoryImageUpload } from '../middleware/uploadMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import {
  adminCampaignsRequest,
  campaignActionRequest,
  campaignBannerRequest,
  campaignProductOptionsRequest,
  campaignRequest,
  createCampaignRequest,
  updateCampaignRequest,
} from '../validators/campaignValidator.ts';

// Admin: flash sales and campaigns (docs/CAMPAIGNS.md), at /api/v1/admin/campaigns.
const router = Router();

router.use(authMiddleware, authorize('admin'));

router.get('/', validateRequest(adminCampaignsRequest), listCampaigns);
router.post('/', campaignWriteLimiter, validateRequest(createCampaignRequest), postCampaign);
router.get('/product-options', validateRequest(campaignProductOptionsRequest), listProductOptions);
router.get('/:id', validateRequest(campaignRequest), getCampaign);
router.put('/:id', campaignWriteLimiter, validateRequest(updateCampaignRequest), putCampaign);
router.delete('/:id', campaignWriteLimiter, validateRequest(campaignRequest), removeCampaign);
// One picture, checked like category pictures (JPG / PNG / WEBP, size limit).
router.put('/:id/banner', campaignWriteLimiter, categoryImageUpload, validateRequest(campaignBannerRequest), putCampaignBanner);
router.patch('/:id/pause', campaignWriteLimiter, validateRequest(campaignActionRequest), campaignAction('pause'));
router.patch('/:id/resume', campaignWriteLimiter, validateRequest(campaignActionRequest), campaignAction('resume'));
router.patch('/:id/cancel', campaignWriteLimiter, validateRequest(campaignActionRequest), campaignAction('cancel'));

export default router;
