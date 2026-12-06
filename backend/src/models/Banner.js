import mongoose from 'mongoose';

export const BANNER_PLACEMENTS = ['hero', 'side', 'promo', 'wide'];

const bannerSchema = new mongoose.Schema(
  {
    placement: { type: String, enum: BANNER_PLACEMENTS, required: true },
    tag: { type: String, default: '' },
    title: { type: String, required: true },
    subtitle: { type: String, default: '' },
    cta: { type: String, default: 'Shop Now' },
    // Category slug the banner points to (opens the shop filtered by it).
    category: { type: String, default: '' },
    image: { type: String, required: true },
    theme: { type: String, enum: ['light', 'dark'], default: 'dark' },
    active: { type: Boolean, default: true },
    order: { type: Number, default: 0 },
  },
  { timestamps: true },
);

export default mongoose.model('Banner', bannerSchema);
