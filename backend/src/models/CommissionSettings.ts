import mongoose from 'mongoose';

// The platform commission (docs/SELLER_ANALYTICS.md): one document, saved by an admin. While there is none, the
// rate is 0: ShopSphere charges sellers nothing until an admin sets a rate. Changing it only affects orders placed
// afterwards: each order part keeps the rate it was placed with (Order.fulfillments.commissionRate).
export const COMMISSION_SETTINGS_ID = 'commission';
/** Highest rate an admin can set, in %. */
export const MAX_COMMISSION_RATE = 50;

const commissionSettingsSchema = new mongoose.Schema(
  {
    _id: { type: String, required: true },
    platformRate: { type: Number, required: true, min: 0, max: MAX_COMMISSION_RATE, default: 0 },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

export default mongoose.model('CommissionSettings', commissionSettingsSchema);
