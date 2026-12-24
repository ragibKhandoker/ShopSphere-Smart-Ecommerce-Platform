import { Router } from 'express';
import { getInquiries, getInquiry, patchInquiry, postContact, postInquiryNote } from '../controllers/contactController.ts';
import { authMiddleware, authorize, optionalAuth } from '../middleware/authMiddleware.ts';
import { contactLimiter, legalWriteLimiter } from '../middleware/rateLimitMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { contactRequest, inquiriesRequest, inquiryNoteRequest, inquiryRequest, inquiryStatusRequest } from '../validators/contactValidator.ts';

// The contact form (docs/LEGAL_PAGES.md), at /api/v1/contact: signed in or not. Validated first, so that correcting a
// field doesn't use up the few messages one address may send.
export const contactRoutes = Router();
contactRoutes.post('/', optionalAuth, validateRequest(contactRequest), contactLimiter, postContact);

// Admin: the inquiries, at /api/v1/admin/contact-inquiries.
export const adminContactRoutes = Router();
adminContactRoutes.use(authMiddleware, authorize('admin'));
adminContactRoutes.get('/', validateRequest(inquiriesRequest), getInquiries);
adminContactRoutes.get('/:id', validateRequest(inquiryRequest), getInquiry);
adminContactRoutes.patch('/:id', legalWriteLimiter, validateRequest(inquiryStatusRequest), patchInquiry);
adminContactRoutes.post('/:id/notes', legalWriteLimiter, validateRequest(inquiryNoteRequest), postInquiryNote);
