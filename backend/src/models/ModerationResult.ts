import mongoose from 'mongoose';
import { MODERATION_STATUSES } from './Product.js';

// The outcome of one completed check (docs/AI_MODERATION_QUEUE.md): the unified risk score with its breakdown, the
// decision, the validated AI review and what it cost. One per completed job (and one per check decided at once while
// saving), kept as history: ListingModeration holds the current state, this how each check came to it.
//
// contentHash names exactly what the AI read (text, photos, category): another check of the same content, of this
// or of any listing, reuses its aiReview instead of asking the model again.

const moderationResultSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    job: { type: mongoose.Schema.Types.ObjectId, ref: 'ModerationJob', default: null },
    jobId: { type: String, default: null },
    rev: { type: String, required: true },
    contentHash: { type: String, default: '' },
    overallRiskScore: { type: Number, min: 0, max: 100, required: true },
    riskLevel: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'], required: true },
    finalDecision: { type: String, enum: ['AUTO_APPROVED', 'PENDING_ADMIN_REVIEW', 'CHANGES_REQUIRED', 'REJECTED', 'SUSPENDED'], required: true },
    status: { type: String, enum: MODERATION_STATUSES, required: true },
    breakdown: {
      rules: { type: Number, default: 0 },
      ai: { type: Number, default: 0 },
      photos: { type: Number, default: 0 },
      price: { type: Number, default: 0 },
    },
    aiState: { type: String, enum: ['ok', 'cached', 'failed', 'refused', 'not_used', 'skipped'], default: 'not_used' },
    // The model's review, validated against the schema in aiModeration.service.ts. Admins only.
    aiReview: { type: mongoose.Schema.Types.Mixed, default: null },
    aiError: { type: String, default: null, maxlength: 300 },
    // The hits the decision used (the same shape as ListingModeration.hits).
    hits: { type: [mongoose.Schema.Types.Mixed], default: [] },
    categories: { type: [String], default: [] },
    aiUsage: {
      model: { type: String, default: null },
      inputTokens: { type: Number, default: 0 },
      outputTokens: { type: Number, default: 0 },
      costUsd: { type: Number, default: 0 },
      cached: { type: Boolean, default: false },
      durationMs: { type: Number, default: null },
    },
    // An admin's review of this result (moderation center).
    reviewAction: { type: String, default: null },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);

moderationResultSchema.index({ product: 1, createdAt: -1 });
moderationResultSchema.index({ contentHash: 1, createdAt: -1 }, { partialFilterExpression: { aiState: 'ok' } });
moderationResultSchema.index({ riskLevel: 1, createdAt: -1 });
moderationResultSchema.index({ createdAt: -1 });

export default mongoose.model('ModerationResult', moderationResultSchema);
