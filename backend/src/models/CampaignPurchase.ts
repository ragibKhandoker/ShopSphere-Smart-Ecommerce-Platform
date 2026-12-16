import mongoose from 'mongoose';

// How many units of a campaign product one account bought at the campaign price (not cancelled), so the
// limit per customer holds over all their orders, also when two orders are placed at the same moment:
// the count only goes up with a conditional update (services/campaignPricing.ts).
const campaignPurchaseSchema = new mongoose.Schema(
  {
    campaignProduct: { type: mongoose.Schema.Types.ObjectId, ref: 'CampaignProduct', required: true },
    user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    quantity: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);

campaignPurchaseSchema.index({ campaignProduct: 1, user: 1 }, { unique: true });
campaignPurchaseSchema.index({ user: 1 });

export default mongoose.model('CampaignPurchase', campaignPurchaseSchema);
