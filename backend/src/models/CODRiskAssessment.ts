import type { CodRecommendedAction, CodReviewAction, CodRiskLevel, CodRiskStatus, CodSignalCategory } from '@shopsphere/shared';
import mongoose from 'mongoose';

// The COD risk check of one order (docs/COD_RISK.md, services/codRisk). One row per order: analysing it again
// updates the row and counts the run, so there are never two assessments of the same order. Every review is
// added to `history`, never changed. No phone number or address is stored: only keyed hashes of them, to notice
// changes and shared phones without being able to read them back.

export const COD_RISK_LEVELS = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const satisfies readonly CodRiskLevel[];
export const COD_RISK_STATUSES = ['PENDING_REVIEW', 'APPROVED', 'REJECTED', 'VERIFICATION_REQUIRED', 'FALSE_POSITIVE'] as const satisfies readonly CodRiskStatus[];
export const COD_ACTIONS = ['ALLOW', 'ALLOW_WITH_CONFIRMATION', 'REQUIRE_PHONE_VERIFICATION', 'HOLD_FOR_REVIEW'] as const satisfies readonly CodRecommendedAction[];
export const COD_SIGNAL_CATEGORIES = [
  'cancellation',
  'unreachable',
  'failedDelivery',
  'frequency',
  'unverifiedPhone',
  'recentBehavior',
] as const satisfies readonly CodSignalCategory[];
export const COD_REVIEW_ACTIONS = [
  'approve',
  'reject',
  'request_phone_verification',
  'request_confirmation',
  'false_positive',
  'note',
  'override',
] as const satisfies readonly CodReviewAction[];
/** Statuses an admin still has to look at, or the customer still has to act on. */
export const OPEN_COD_STATUSES: readonly CodRiskStatus[] = ['PENDING_REVIEW', 'VERIFICATION_REQUIRED'];

const signalSchema = new mongoose.Schema(
  {
    category: { type: String, enum: COD_SIGNAL_CATEGORIES, required: true },
    code: { type: String, required: true },
    points: { type: Number, required: true, min: 0, max: 100 },
    detail: { type: String, default: '' },
  },
  { _id: false },
);

const reviewEventSchema = new mongoose.Schema(
  {
    action: { type: String, enum: [...COD_REVIEW_ACTIONS, 'phone_verified', 'otp_locked', 'confirmed', 'reanalyzed'], required: true },
    previousStatus: { type: String, enum: COD_RISK_STATUSES, required: true },
    newStatus: { type: String, enum: COD_RISK_STATUSES, required: true },
    note: { type: String, default: '' },
    overrideLevel: { type: String, enum: COD_RISK_LEVELS },
    // Missing for what the customer or the system did.
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    at: { type: Date, required: true },
  },
  { _id: false },
);

const breakdownSchema = new mongoose.Schema(
  {
    cancellation: { type: Number, default: 0 },
    unreachable: { type: Number, default: 0 },
    failedDelivery: { type: Number, default: 0 },
    frequency: { type: Number, default: 0 },
    unverifiedPhone: { type: Number, default: 0 },
    recentBehavior: { type: Number, default: 0 },
  },
  { _id: false },
);

const codRiskAssessmentSchema = new mongoose.Schema(
  {
    order: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, immutable: true },
    orderNumber: { type: String, required: true },
    orderTotal: { type: Number, required: true, min: 0 },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },

    riskScore: { type: Number, required: true, min: 0, max: 100 },
    riskLevel: { type: String, enum: COD_RISK_LEVELS, required: true },
    /** The level the score gave, before any override. */
    computedLevel: { type: String, enum: COD_RISK_LEVELS, required: true },
    riskStatus: { type: String, enum: COD_RISK_STATUSES, required: true },
    recommendedAction: { type: String, enum: COD_ACTIONS, required: true },
    signals: { type: [signalSchema], default: [] },
    reasons: { type: [String], default: [] },
    breakdown: { type: breakdownSchema, default: () => ({}) },

    override: {
      type: new mongoose.Schema({ level: { type: String, enum: COD_RISK_LEVELS, required: true }, reason: { type: String, required: true }, at: { type: Date, required: true } }, { _id: false }),
      default: undefined,
    },
    /** Keyed hashes (HMAC): the delivery phone and address can be compared, never read. */
    phoneHash: { type: String, required: true, select: false },
    addressHash: { type: String, required: true, select: false },

    confirmationRequested: { type: Boolean, default: false },
    confirmedAt: { type: Date, default: null },
    phoneVerified: { type: Boolean, default: false },
    otpFailures: { type: Number, default: 0, min: 0 },
    analysisCount: { type: Number, default: 1, min: 1 },
    /** Which admin alerts were sent about it, so none is sent twice. */
    alertsSent: { type: [String], default: [] },

    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
    reviewedAt: { type: Date, default: null },
    history: { type: [reviewEventSchema], default: [] },
  },
  { timestamps: true },
);

// One assessment per order.
codRiskAssessmentSchema.index({ order: 1 }, { unique: true });
// The admin queue: newest, by level or status, by score.
codRiskAssessmentSchema.index({ createdAt: -1 });
codRiskAssessmentSchema.index({ riskLevel: 1, createdAt: -1 });
codRiskAssessmentSchema.index({ riskStatus: 1, createdAt: -1 });
codRiskAssessmentSchema.index({ riskScore: -1, createdAt: -1 });
// A customer's assessments (profile page, repeated suspicious orders, phone / address changes).
codRiskAssessmentSchema.index({ customer: 1, createdAt: -1 });
// Other accounts with the same delivery phone.
codRiskAssessmentSchema.index({ phoneHash: 1, customer: 1 });

export default mongoose.model('CODRiskAssessment', codRiskAssessmentSchema);
