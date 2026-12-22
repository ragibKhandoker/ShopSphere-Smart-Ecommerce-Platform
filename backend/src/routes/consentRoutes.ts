import { Router } from 'express';
import { getConsentById, putConsent } from '../controllers/consentController.ts';
import { consentLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { consentRequest, saveConsentRequest } from '../validators/consentValidator.ts';

// Cookie consent of this browser (docs/COOKIE_CONSENT.md). No sign-in: visitors decide before signing in.
// The admin side is in adminRoutes (/api/v1/admin/consent).
const router = Router();

router.post('/', consentLimiter, validateRequest(saveConsentRequest), putConsent);
router.get('/:consentId', consentLimiter, validateRequest(consentRequest), getConsentById);

export default router;
