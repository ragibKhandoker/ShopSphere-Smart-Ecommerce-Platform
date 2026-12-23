import { Router } from 'express';
import {
  addContactAttempt,
  getAssessment,
  getCustomerProfile,
  listAssessments,
  reconcileCustomer,
  reviewCodRisk,
} from '../controllers/codRiskController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { moderationWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import {
  codRiskRequest,
  customerCodRiskRequest,
  listCodRiskRequest,
  logContactAttemptRequest,
  reviewCodRiskRequest,
} from '../validators/codRiskValidator.ts';

// COD Fraud & Risk Monitoring (docs/COD_RISK.md), admins only (ShopSphere's staff are admin accounts).
const router = Router();

router.use(authMiddleware, authorize('admin'));

router.get('/', validateRequest(listCodRiskRequest), listAssessments);
// Before '/:id', so these names aren't read as an assessment id.
router.post('/contact-attempt', moderationWriteLimiter, validateRequest(logContactAttemptRequest), addContactAttempt);
router.get('/customers/:customerId', validateRequest(customerCodRiskRequest), getCustomerProfile);
router.post('/customers/:customerId/reconcile', moderationWriteLimiter, validateRequest(customerCodRiskRequest), reconcileCustomer);
router.get('/:id', validateRequest(codRiskRequest), getAssessment);
router.patch('/:id/review', moderationWriteLimiter, validateRequest(reviewCodRiskRequest), reviewCodRisk);

export default router;
