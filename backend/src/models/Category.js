import mongoose from 'mongoose';

// A main category has no parent; a sub-category points to its parent. Levels: main category,
// sub-category, and up to two more below it.
export const MAX_CATEGORY_LEVELS = 4;

const categorySchema = new mongoose.Schema(
  {
    // Unique across the whole store (not only among siblings): a slug alone identifies a category.
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 80 },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    description: { type: String, trim: true, maxlength: 500, default: '' },
    // The picture's URL, or '' for none.
    image: { type: String, default: '' },
    // Set when the picture was uploaded here (not a link), so it can be deleted from storage.
    imageFile: {
      type: new mongoose.Schema(
        {
          public_id: { type: String, required: true },
          provider: { type: String, enum: ['cloudinary', 'local'], required: true },
        },
        { _id: false },
      ),
      default: undefined,
    },
    parentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', default: null },
    // Off: hidden from customers, together with everything below it.
    isActive: { type: Boolean, default: true },
    // Position among its siblings ("displayOrder" in the API).
    order: { type: Number, default: 0 },
    seoTitle: { type: String, trim: true, maxlength: 70, default: '' },
    seoDescription: { type: String, trim: true, maxlength: 170, default: '' },
  },
  { timestamps: true },
);

categorySchema.index({ parentId: 1, order: 1 });

export default mongoose.model('Category', categorySchema);
