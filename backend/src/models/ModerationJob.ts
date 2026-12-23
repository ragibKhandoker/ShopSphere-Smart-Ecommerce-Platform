import mongoose from 'mongoose';

// One background check of one listing version (docs/AI_MODERATION_QUEUE.md). The queue itself stays
// ListingModeration.job (claimed atomically by the workers, no Redis); this is the job's record: its status,
// attempts, timing, AI usage and result, for the AI Product Moderation Center and the queue statistics.
//
// jobId is deterministic, `${productId}:${rev}` for the check of a save, so a repeat of the same save can never
// queue the same check twice; a re-analysis or retry of that version adds `:${n}`. Only one job of a listing is
// active (QUEUED, PROCESSING, RETRYING) at a time: `active` with its partial unique index.

export const JOB_STATUSES = ['QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'RETRYING', 'CANCELLED'] as const;
export const ACTIVE_JOB_STATUSES = ['QUEUED', 'PROCESSING', 'RETRYING'] as const;
export const JOB_TYPES = ['create', 'update', 'resubmit', 'reanalyze', 'retry'] as const;
export const JOB_PRIORITIES = ['high', 'normal', 'low'] as const;

const moderationJobSchema = new mongoose.Schema(
  {
    jobId: { type: String, required: true },
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    // The listing version checked (Product.moderation.rev).
    rev: { type: String, required: true },
    moderationType: { type: String, enum: JOB_TYPES, required: true },
    priority: { type: String, enum: JOB_PRIORITIES, default: 'normal' },
    status: { type: String, enum: JOB_STATUSES, default: 'QUEUED' },
    // true while QUEUED / PROCESSING / RETRYING: at most one such job per listing.
    active: { type: Boolean, default: true },
    // What the check reads in the background.
    parts: {
      text: { type: Boolean, default: false },
      images: { type: Boolean, default: false },
      photos: { type: Boolean, default: false },
      review: { type: Boolean, default: false },
    },
    attemptsMade: { type: Number, default: 0 },
    maximumAttempts: { type: Number, default: 5 },
    queuedAt: { type: Date, default: Date.now },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    nextRetryAt: { type: Date, default: null },
    // A short code or sentence: never a provider's raw response or a stack trace.
    lastError: { type: String, default: null, maxlength: 300 },
    cancelledReason: { type: String, default: null, maxlength: 500 },
    // Who asked for it: the seller who saved, the seller who resubmitted, or the admin who re-analyzed / retried.
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    result: { type: mongoose.Schema.Types.ObjectId, ref: 'ModerationResult', default: null },
    // Filled when the job completes (also kept on the result), for sorting and filtering the jobs table.
    riskScore: { type: Number, default: null },
    riskLevel: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL', null], default: null },
    finalDecision: { type: String, default: null },
    categories: { type: [String], default: [] },
    aiState: { type: String, default: null },
    aiUsage: {
      model: { type: String, default: null },
      inputTokens: { type: Number, default: 0 },
      outputTokens: { type: Number, default: 0 },
      costUsd: { type: Number, default: 0 },
      cached: { type: Boolean, default: false },
      calls: { type: Number, default: 0 },
      failures: { type: Number, default: 0 },
    },
    durationMs: { type: Number, default: null },
    // The worker that processed it last (host:pid).
    worker: { type: String, default: null },
    // Admin alerts already sent for this job (each once).
    alertsSent: { type: [String], default: [] },
  },
  { timestamps: true },
);

moderationJobSchema.index({ jobId: 1 }, { unique: true });
moderationJobSchema.index({ product: 1 }, { unique: true, partialFilterExpression: { active: true }, name: 'one_active_job_per_listing' });
moderationJobSchema.index({ product: 1, queuedAt: -1 });
moderationJobSchema.index({ status: 1, queuedAt: 1 });
moderationJobSchema.index({ riskScore: -1, queuedAt: -1 });
moderationJobSchema.index({ seller: 1, queuedAt: -1 });
moderationJobSchema.index({ completedAt: -1 });

export default mongoose.model('ModerationJob', moderationJobSchema);
