import mongoose from 'mongoose';

/** Most products one account can save. */
export const MAX_WISHLIST_ITEMS = 500;

// One wishlist per account. It only points to products: names, prices and stock are always read
// from the product itself, so the wishlist never shows old details.
const wishlistSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    // Oldest first. services/wishlist.ts adds items in a way that can't save a product twice.
    items: {
      type: [
        {
          _id: false,
          productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
          addedAt: { type: Date, default: Date.now, required: true },
        },
      ],
      default: [],
    },
  },
  { timestamps: true },
);

// Finding the wishlists a deleted product has to leave.
wishlistSchema.index({ 'items.productId': 1 });
// Trending products: what was saved lately (services/homepageShelves.ts).
wishlistSchema.index({ 'items.addedAt': 1 });

export default mongoose.model('Wishlist', wishlistSchema);
