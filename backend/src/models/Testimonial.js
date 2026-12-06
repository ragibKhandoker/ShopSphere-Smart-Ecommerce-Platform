import mongoose from 'mongoose';

const testimonialSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true },
    location: { type: String, default: '' },
    rating: { type: Number, default: 5, min: 1, max: 5 },
    text: { type: String, required: true },
    product: { type: String, default: '' },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);

export default mongoose.model('Testimonial', testimonialSchema);
