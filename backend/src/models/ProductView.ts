import mongoose from 'mongoose';

// One counted view of a product page (docs/PRODUCT_DISCOVERY_ANALYTICS.md): the source of total and unique views. Only
// with the visitor's analytics consent, only of products listed in the shop, never from bots, sellers or admins, and
// once per visitor and product per session window (PRODUCT_VIEW_SESSION_MINUTES). The viewer is a keyed hash
// (utils/visitor.ts), never an account id or IP address. The day counters of Trending (ProductEngagement) are counted
// from the same events. Deleted after PRODUCT_VIEW_DAYS.

export const VIEW_SOURCES = ['search', 'category', 'home', 'recommendation', 'wishlist', 'store', 'campaign', 'direct', 'other'] as const;
export const VIEW_DEVICES = ['desktop', 'mobile', 'tablet'] as const;

const productViewSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    /** The shop the product belonged to when it was viewed: its analytics, even if the product changes hands. */
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    viewer: { type: String, required: true },
    signedIn: { type: Boolean, default: false },
    at: { type: Date, default: Date.now, required: true },
    source: { type: String, enum: VIEW_SOURCES, default: 'direct' },
    device: { type: String, enum: VIEW_DEVICES, required: true },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);

productViewSchema.index({ seller: 1, at: 1 });
// The admins' platform-wide figures (no seller) and the start of "all time".
productViewSchema.index({ at: 1 });
// A longer session window than the half hour of ProductEventSeen: this viewer's last view of this product.
productViewSchema.index({ viewer: 1, product: 1, at: -1 });
productViewSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('ProductView', productViewSchema);
