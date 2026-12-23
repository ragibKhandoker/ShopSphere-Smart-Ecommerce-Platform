import mongoose from 'mongoose';
import { COD_RISK_LEVELS } from './CODRiskAssessment.ts';

// What a customer's COD history adds up to (docs/COD_RISK.md). A summary only: every number is worked out again from
// the orders, contact attempts and phone codes themselves at every assessment, and by "Reconcile" on the admin page,
// so it can never drift from the truth for long. One row per customer.

const customerCodRiskProfileSchema = new mongoose.Schema(
  {
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },

    totalCodOrders: { type: Number, default: 0, min: 0 },
    deliveredOrders: { type: Number, default: 0, min: 0 },
    customerCancellations: { type: Number, default: 0, min: 0 },
    cancellationsLast7Days: { type: Number, default: 0, min: 0 },
    cancellationsLast30Days: { type: Number, default: 0, min: 0 },
    quickCancellations: { type: Number, default: 0, min: 0 },
    failedDeliveriesCustomer: { type: Number, default: 0, min: 0 },
    failedDeliveriesOther: { type: Number, default: 0, min: 0 },
    contactAttempts: { type: Number, default: 0, min: 0 },
    unreachableAttempts: { type: Number, default: 0, min: 0 },
    answeredAttempts: { type: Number, default: 0, min: 0 },
    otpFailures: { type: Number, default: 0, min: 0 },

    cancellationRate: { type: Number, default: 0, min: 0, max: 1 },
    failedDeliveryRate: { type: Number, default: 0, min: 0, max: 1 },
    unreachableRate: { type: Number, default: 0, min: 0, max: 1 },

    currentScore: { type: Number, default: 0, min: 0, max: 100 },
    currentLevel: { type: String, enum: COD_RISK_LEVELS, default: 'LOW' },
    lastAssessedAt: { type: Date, default: null },
    reconciledAt: { type: Date, default: null },
  },
  { timestamps: true },
);

customerCodRiskProfileSchema.index({ customer: 1 }, { unique: true });
customerCodRiskProfileSchema.index({ currentScore: -1 });

export default mongoose.model('CustomerCODRiskProfile', customerCodRiskProfileSchema);
