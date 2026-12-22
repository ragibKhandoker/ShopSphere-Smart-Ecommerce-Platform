import { Router } from 'express';
import { getActive, getOverview, getPublicCampaign, getPublicCampaignProducts, getUpcoming, runSchedule } from '../controllers/campaignController.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { publicCampaignProductsRequest, publicCampaignRequest } from '../validators/campaignValidator.ts';

// Flash sales and campaigns for everyone (docs/CAMPAIGNS.md), at /api/v1/campaigns. Only scheduled and active
// campaigns are ever shown.
const router = Router();

router.get('/', getOverview);
router.get('/active', getActive);
router.get('/upcoming', getUpcoming);
// For an outside cron, with CAMPAIGN_CRON_SECRET only.
router.post('/schedule/run', runSchedule);
router.get('/:slug', validateRequest(publicCampaignRequest), getPublicCampaign);
router.get('/:slug/products', validateRequest(publicCampaignProductsRequest), getPublicCampaignProducts);

export default router;
