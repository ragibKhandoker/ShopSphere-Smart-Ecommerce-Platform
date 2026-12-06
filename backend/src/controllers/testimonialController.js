import Testimonial from '../models/Testimonial.js';

// GET /api/testimonials
export const getTestimonials = async (req, res) => {
  const testimonials = await Testimonial.find({ active: true }).sort({ createdAt: -1 }).limit(12);
  res.json(testimonials);
};

// POST /api/testimonials
export const createTestimonial = async (req, res) => {
  const testimonial = await Testimonial.create(req.body);
  res.status(201).json(testimonial);
};
