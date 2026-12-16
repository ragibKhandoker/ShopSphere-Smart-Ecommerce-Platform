import type { CampaignDiscountType } from '@shopsphere/shared';
import mongoose from 'mongoose';

// One product of a campaign, with its discount and campaign stock (docs/CAMPAIGNS.md). The product's own
// price is never changed: the campaign price is worked out from it (services/campaignPricing.ts).
//
// startAt, endAt and `live` are copies of the campaign's, kept in step by services/campaigns.ts, so the
// price of any product can be found with one indexed query.

export const DISCOUNT_TYPES = ['percentage', 'fixed_amount', 'fixed_price'] as const satisfies readonly CampaignDiscountType[];
/** At most this % off: a campaign never gives a product away. */
export const MAX_PERCENT = 99;

const campaignProductSchema = new mongoose.Schema(
  {
    campaign: { type: mongoose.Schema.Types.ObjectId, ref: 'Campaign', required: true },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    discountType: { type: String, enum: DISCOUNT_TYPES, required: true },
    discountValue: { type: Number, required: true, min: 0 },
    // The campaign price and the selling price it was worked out from, when the campaign was last saved
    // (for reports). What a customer pays is worked out again from the product's price at that moment.
    campaignPrice: { type: Number, required: true, min: 0 },
    regularPrice: { type: Number, required: true, min: 0 },
    // null: no separate limit, the product's own stock.
    allocatedStock: { type: Number, default: null, min: 0 },
    // Units bought at the campaign price and not cancelled.
    soldQuantity: { type: Number, default: 0, min: 0 },
    maxPerCustomer: { type: Number, default: null, min: 1 },
    startAt: { type: Date, required: true },
    endAt: { type: Date, required: true },
    // The campaign is scheduled or active (not a draft, paused, completed or cancelled).
    live: { type: Boolean, default: false },
  },
  { timestamps: true },
);

// A product once per campaign.
campaignProductSchema.index({ campaign: 1, product: 1 }, { unique: true });
// The price of products now: live entries whose window includes this moment.
campaignProductSchema.index({ product: 1, live: 1, endAt: 1 });
// Everything live that hasn't ended (the price list cache).
campaignProductSchema.index({ live: 1, endAt: 1 });

export default mongoose.model('CampaignProduct', campaignProductSchema);
