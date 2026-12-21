import mongoose from 'mongoose';

// What a signed-in customer looked at or put in their cart, for their own "For You" shelf
// (services/homepageShelves.ts, docs/HOMEPAGE_SHELVES.md). Only kept with analytics consent, only for the
// account itself (never shown to anyone else), removed after INTERACTION_DAYS, deleted when the account is
// closed (services/accountClosure.ts) and part of the account's data export (services/accountData.ts).

export const INTERACTION_TYPES = ['view', 'cart'] as const;
export type InteractionType = (typeof INTERACTION_TYPES)[number];

/** Days an interaction is kept. */
export const INTERACTION_DAYS = 90;

const productInteractionSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    type: { type: String, enum: INTERACTION_TYPES, required: true },
    at: { type: Date, default: Date.now, required: true },
  },
  { versionKey: false },
);

// The latest of one account.
productInteractionSchema.index({ user: 1, at: -1 });
// Conversion estimates of seller analytics (services/discoveryAnalytics.ts): a product's viewers in a period.
productInteractionSchema.index({ product: 1, type: 1, at: 1 });
productInteractionSchema.index({ at: 1 }, { expireAfterSeconds: INTERACTION_DAYS * 86_400 });

export default mongoose.model('ProductInteraction', productInteractionSchema);
