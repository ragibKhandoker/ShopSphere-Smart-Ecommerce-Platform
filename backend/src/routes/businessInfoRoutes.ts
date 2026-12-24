import { Router } from 'express';
import { getAdminBusinessInfo, getBusinessInfo, putBusinessInfo } from '../controllers/businessInfoController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { legalWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { businessInfoRequest } from '../validators/businessInfoValidator.ts';

// The shop's contact details (docs/LEGAL_PAGES.md), at /api/v1/business-info: what every page's footer shows.
export const businessInfoRoutes = Router();
businessInfoRoutes.get('/', getBusinessInfo);

// Admin: all business details, at /api/v1/admin/business-info.
export const adminBusinessInfoRoutes = Router();
adminBusinessInfoRoutes.use(authMiddleware, authorize('admin'));
adminBusinessInfoRoutes.get('/', getAdminBusinessInfo);
adminBusinessInfoRoutes.put('/', legalWriteLimiter, validateRequest(businessInfoRequest), putBusinessInfo);
