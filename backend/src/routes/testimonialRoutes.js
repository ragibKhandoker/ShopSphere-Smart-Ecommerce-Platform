import { Router } from 'express';
import { createTestimonial, getTestimonials } from '../controllers/testimonialController.ts';
import { authMiddleware, authorize } from '../middleware/authMiddleware.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { createTestimonialRequest } from '../validators/contentValidator.ts';

const router = Router();

// Anyone sees the testimonials; only admins add them.
router
  .route('/')
  .get(getTestimonials)
  .post(authMiddleware, authorize('admin'), validateRequest(createTestimonialRequest), createTestimonial);

export default router;
