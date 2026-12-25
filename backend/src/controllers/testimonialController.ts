import type { Testimonial as PublicTestimonial, TestimonialListResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import Testimonial from '../models/Testimonial.js';
import type { Reply } from '../utils/apiResponse.ts';
import { testimonialJson } from '../utils/modelJson.ts';
import { createTestimonialRequest } from '../validators/contentValidator.ts';

// GET /api/v1/testimonials
export const getTestimonials = async (_req: Request, res: Reply<TestimonialListResponse>) => {
  const testimonials = await Testimonial.find({ active: true }).sort({ createdAt: -1 }).limit(12);
  res.json(testimonials.map(testimonialJson));
};

// POST /api/v1/testimonials   (admin)
export const createTestimonial = async (req: Request, res: Reply<PublicTestimonial>) => {
  const testimonial = await Testimonial.create(validated(req, createTestimonialRequest).body);
  res.status(201).json(testimonialJson(testimonial));
};
