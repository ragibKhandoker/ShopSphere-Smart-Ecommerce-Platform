import { Router } from 'express';
import { analyzeProposedPrice } from '../controllers/priceAnomalyController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { priceAnalyzeLimiter } from '../middleware/rateLimitMiddleware.ts';
import { requireApprovedSeller } from '../middleware/sellerMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { analyzeRequest } from '../validators/priceAnomalyValidator.ts';

// Odd-price detection (docs/PRICE_ANOMALY.md): the price check of the product form. Approved sellers and admins.
const router = Router();

router.post('/analyze', priceAnalyzeLimiter, authMiddleware, authorize('admin', 'seller'), requireApprovedSeller, validateRequest(analyzeRequest), analyzeProposedPrice);

export default router;
