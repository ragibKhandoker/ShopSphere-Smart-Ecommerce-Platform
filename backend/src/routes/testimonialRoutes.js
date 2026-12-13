import { Router } from 'express';
import { createTestimonial, getTestimonials } from '../controllers/testimonialController.ts';
import { validateRequest } from '../middleware/validateMiddleware.ts';
import { createTestimonialRequest } from '../validators/contentValidator.ts';

const router = Router();

router.route('/').get(getTestimonials).post(validateRequest(createTestimonialRequest), createTestimonial);

export default router;
