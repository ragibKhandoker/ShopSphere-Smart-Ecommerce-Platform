import mongoose from 'mongoose';

export const MAX_REVIEW_LENGTH = 1000;

// A customer's review of a seller's product they bought. One per customer and product: writing again
// changes it. services/reviews.ts checks the purchase and keeps the product's own rating in step.
const reviewSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    /** The delivered order that proves the purchase. */
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, default: '', maxlength: MAX_REVIEW_LENGTH },
    // As in the order, for when the product is gone.
    productTitle: { type: String, required: true },
    productImage: { type: String, default: '' },
  },
  { timestamps: true },
);

reviewSchema.index({ user: 1, product: 1 }, { unique: true });
// A store's reviews, newest first, and its average.
reviewSchema.index({ seller: 1, createdAt: -1, _id: -1 });
reviewSchema.index({ product: 1 });

export default mongoose.model('Review', reviewSchema);
