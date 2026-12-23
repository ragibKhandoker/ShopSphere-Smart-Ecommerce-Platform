import mongoose from 'mongoose';

// Odd-price detection (docs/PRICE_ANOMALY.md): one record per product whose price was found unusual (medium risk
// or more). Analysing the same product again updates it: there is never more than one alert per product.

export const PRICE_RISK_LEVELS = ['NORMAL', 'LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export const PRICE_ANOMALY_TYPES = ['NONE', 'UNUSUALLY_LOW_PRICE', 'UNUSUALLY_HIGH_PRICE', 'EXTREME_PRICE_CHANGE', 'INVALID_PRICE', 'INSUFFICIENT_DATA'] as const;
export const PRICE_REVIEW_STATUSES = ['pending', 'flagged', 'clarification_requested', 'approved', 'rejected', 'false_positive', 'resolved'] as const;
/** Waiting for an admin (or the seller, after a clarification request). */
export const OPEN_PRICE_STATUSES = ['pending', 'flagged', 'clarification_requested'] as const;
export const PRICE_REVIEW_ACTIONS = ['approve', 'reject', 'request_clarification', 'false_positive', 'note'] as const;
export const PRICE_COMPARISON_LEVELS = ['brand_model', 'subcategory_specs', 'subcategory', 'category', 'none'] as const;

const priceAnomalySchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    category: { type: String, default: '' },
    categoryId: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', default: null },

    listedPrice: { type: Number, required: true },
    oldPrice: { type: Number, default: null },
    previousPrice: { type: Number, default: null },
    referenceMedianPrice: { type: Number, default: null },
    referenceLow: { type: Number, default: null },
    referenceHigh: { type: Number, default: null },
    deviationPercentage: { type: Number, default: null },
    /** |deviation|, for sorting by the largest deviation either way. */
    absDeviation: { type: Number, default: 0 },
    priceChangePercentage: { type: Number, default: null },
    riskScore: { type: Number, required: true, min: 0, max: 100 },
    riskLevel: { type: String, enum: PRICE_RISK_LEVELS, required: true },
    anomalyType: { type: String, enum: PRICE_ANOMALY_TYPES, required: true },
    confidence: { type: Number, default: 0 },
    reasons: { type: [String], default: [] },
    /** How the comparison was made (admins only). */
    details: {
      comparisonLevel: { type: String, enum: PRICE_COMPARISON_LEVELS, default: 'none' },
      comparableCount: { type: Number, default: 0 },
      condition: { type: String, default: 'new' },
      specs: { type: [String], default: [] },
      robustZ: { type: Number, default: null },
      outsideIqr: { type: Boolean, default: false },
      extremeOutlier: { type: Boolean, default: false },
      priceChangesLast24h: { type: Number, default: 0 },
      promotion: { type: Boolean, default: false },
    },

    reviewStatus: { type: String, enum: PRICE_REVIEW_STATUSES, required: true },
    sellerExplanation: { type: String, default: '', maxlength: 1000 },
    /** The latest decision. */
    adminReview: {
      type: {
        decision: { type: String, enum: PRICE_REVIEW_ACTIONS },
        reason: { type: String, default: '' },
        reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        reviewedAt: { type: Date },
      },
      default: null,
      _id: false,
    },
    /** Internal notes of admins; never shown to the seller. */
    notes: {
      type: [{ text: { type: String, maxlength: 2000 }, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null }, at: { type: Date, default: Date.now }, _id: false }],
      default: [],
    },
    /** How many times this product's price was found unusual. */
    detectionCount: { type: Number, default: 1 },
    flaggedAt: { type: Date, default: Date.now },
    lastDetectedAt: { type: Date, default: Date.now },
  },
  { timestamps: true },
);

priceAnomalySchema.index({ product: 1 }, { unique: true });
priceAnomalySchema.index({ seller: 1, lastDetectedAt: -1 });
priceAnomalySchema.index({ reviewStatus: 1, riskScore: -1 });
priceAnomalySchema.index({ reviewStatus: 1, absDeviation: -1 });
priceAnomalySchema.index({ reviewStatus: 1, lastDetectedAt: -1 });
priceAnomalySchema.index({ riskLevel: 1, reviewStatus: 1 });
priceAnomalySchema.index({ categoryId: 1, reviewStatus: 1 });
priceAnomalySchema.index({ createdAt: -1 });

export default mongoose.model('PriceAnomaly', priceAnomalySchema);
