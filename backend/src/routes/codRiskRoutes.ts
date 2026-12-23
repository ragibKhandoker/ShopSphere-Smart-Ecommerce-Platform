import { Router } from 'express';
import { analyzeCodRisk } from '../controllers/codRiskController.ts';
import { authMiddleware } from '../middleware/authMiddleware.ts';
import { codAnalyzeLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { analyzeCodRiskRequest } from '../validators/codRiskValidator.ts';

// COD checks (docs/COD_RISK.md): a signed-in customer asks what checkout will ask of them; an admin analyses an order
// again. The customer's own verification endpoints are under /orders/:orderId (orderRoutes.ts).
const router = Router();

router.post('/analyze', authMiddleware, codAnalyzeLimiter, validateRequest(analyzeCodRiskRequest), analyzeCodRisk);

export default router;
