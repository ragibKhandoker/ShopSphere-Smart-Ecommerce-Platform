import mongoose from 'mongoose';

// A product was added to or removed from a customer's wishlist (docs/PRODUCT_DISCOVERY_ANALYTICS.md). What is in the
// wishlists right now is read from the wishlists themselves (models/Wishlist.ts); these events only say what happened
// in a period, which the wishlists alone can't (a removed product leaves no trace there). The customer is a keyed hash,
// never the account id: enough to count different customers, not to find out who they are. Repeats of the same
// change within WISHLIST_REPEAT_MINUTES count once. Deleted after WISHLIST_EVENT_DAYS.

export const WISHLIST_EVENT_TYPES = ['add', 'remove'] as const;

const wishlistEventSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    /** The shop the product belonged to at the time. */
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    type: { type: String, enum: WISHLIST_EVENT_TYPES, required: true },
    customer: { type: String, required: true },
    at: { type: Date, default: Date.now, required: true },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);

wishlistEventSchema.index({ seller: 1, at: 1 });
wishlistEventSchema.index({ at: 1 });
wishlistEventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('WishlistEvent', wishlistEventSchema);
