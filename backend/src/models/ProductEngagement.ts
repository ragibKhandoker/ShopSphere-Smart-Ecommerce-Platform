import mongoose from 'mongoose';

// How much interest each product gets, per day: the views and add-to-carts behind Trending Products
// (services/homepageShelves.ts, docs/HOMEPAGE_SHELVES.md). Counters only: nothing here says who it was.
// Only counted with the visitor's analytics consent (utils/visitor.ts), one count per visitor per product
// per half hour (ProductEventSeen below). Wishlist additions and purchases are read from the wishlists and
// orders themselves, so they aren't counted here.

/** Days a day's counters are kept: longer than any window the shelves look back over. */
export const ENGAGEMENT_DAYS_KEPT = 60;

const productEngagementSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    /** YYYY-MM-DD in Bangladesh. */
    day: { type: String, required: true },
    views: { type: Number, default: 0, min: 0 },
    carts: { type: Number, default: 0, min: 0 },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);

productEngagementSchema.index({ product: 1, day: 1 }, { unique: true });
// Trending: every product's counters since a day.
productEngagementSchema.index({ day: 1 });
productEngagementSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const ProductEngagement = mongoose.model('ProductEngagement', productEngagementSchema);

/** One visitor is counted once per product and kind of event within this long. */
export const EVENT_REPEAT_MINUTES = 30;

/** Guests of one network (a household, a mobile operator's shared address) counted per product and kind of event per half hour. */
export const MAX_GUESTS_PER_NETWORK = 10;

// "This visitor's view (or add-to-cart) of this product has been counted": a keyed hash, deleted after half
// an hour, so reloading a page doesn't count again. For guests also a keyed hash of their network and the
// product and kind of event, so that throwing away the guest cookie doesn't count again and again.
const productEventSeenSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    network: { type: String, default: undefined },
    at: { type: Date, default: Date.now, required: true },
  },
  { versionKey: false },
);

productEventSeenSchema.index({ key: 1 }, { unique: true });
productEventSeenSchema.index({ network: 1 }, { sparse: true });
productEventSeenSchema.index({ at: 1 }, { expireAfterSeconds: EVENT_REPEAT_MINUTES * 60 });

export const ProductEventSeen = mongoose.model('ProductEventSeen', productEventSeenSchema);
