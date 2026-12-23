import mongoose from 'mongoose';

// Odd-price detection (docs/PRICE_ANOMALY.md): one entry per change of a product's price. Saving a product without
// changing its price writes nothing.

const productPriceHistorySchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    previousPrice: { type: Number, required: true, min: 0 },
    newPrice: { type: Number, required: true, min: 0 },
    /** (new − previous) / previous × 100, rounded to 0.1. */
    changePercentage: { type: Number, required: true },
    changedBy: { type: String, enum: ['seller', 'admin'], required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

// A product's history, newest first; the changes of the last day / week for the change checks.
productPriceHistorySchema.index({ product: 1, createdAt: -1 });
productPriceHistorySchema.index({ seller: 1, createdAt: -1 });

export default mongoose.model('ProductPriceHistory', productPriceHistorySchema);
