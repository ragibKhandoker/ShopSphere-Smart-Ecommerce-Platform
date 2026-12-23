import mongoose from 'mongoose';
import { MODERATION_STATUSES } from './Product.js';
import { MODERATION_ACTIONS, MODERATION_CATEGORIES, MODERATION_FIELDS, MODERATION_SEVERITIES } from './ModerationRule.ts';

// The moderation report of one product (docs/LISTING_MODERATION.md): one document per product, replaced by each
// check. The history of decisions is in ModerationAuditLog; Product.moderation.status is what the shop filters on.
// The background check (AI provider) is queued here: `job`.

const hitSchema = new mongoose.Schema(
  {
    ruleId: { type: String, required: true },
    name: { type: String, required: true },
    category: { type: String, enum: MODERATION_CATEGORIES, required: true },
    severity: { type: String, enum: MODERATION_SEVERITIES, required: true },
    confidence: { type: Number, min: 0, max: 1, default: 1 },
    reason: { type: String, default: '' },
    action: { type: String, enum: MODERATION_ACTIONS, required: true },
    appliedAction: { type: String, enum: MODERATION_ACTIONS, required: true },
    field: { type: String, enum: [...MODERATION_FIELDS, null], default: null },
    // What matched, at most 120 characters. Never shown to sellers.
    evidence: { type: String, default: '' },
    source: { type: String, enum: ['rules', 'ai_text', 'ai_image', 'image_hash', 'ai_review'], default: 'rules' },
    contextNote: { type: String, default: null },
  },
  { _id: false },
);

const sellerReasonSchema = new mongoose.Schema(
  {
    category: { type: String, enum: MODERATION_CATEGORIES, required: true },
    message: { type: String, required: true },
    policyReference: { type: String, default: '' },
    requirements: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { _id: false },
);

const listingModerationSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    status: { type: String, enum: MODERATION_STATUSES, required: true },
    // 0-100: the weighted risk of what was found.
    score: { type: Number, default: 0, min: 0, max: 100 },
    categories: { type: [String], enum: MODERATION_CATEGORIES, default: [] },
    severity: { type: String, enum: [...MODERATION_SEVERITIES, null], default: null },
    hits: { type: [hitSchema], default: [] },
    reasons: { type: [sellerReasonSchema], default: [] },
    provider: { type: String, default: 'rules' },
    providerState: { type: String, enum: ['not_used', 'pending', 'ok', 'failed', 'skipped'], default: 'not_used' },
    providerError: { type: String, default: null },
    requiresManualReview: { type: Boolean, default: false },
    decidedBy: { type: String, enum: ['system', 'admin'], default: 'system' },
    // What the engine decided last, before any admin: tells false positives apart (an admin approving a held listing).
    autoStatus: { type: String, enum: MODERATION_STATUSES, default: null },
    falsePositive: { type: Boolean, default: false },
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
    // The admin's words to the seller (rejection reason, requested changes).
    feedback: { type: String, default: '' },
    // The listing version checked (Product.moderation.rev), and hashes of its text and photos.
    rev: { type: String, required: true },
    textHash: { type: String, default: '' },
    // The long description, normalised (context.ts descriptionHash): spots descriptions copied across sellers.
    descriptionHash: { type: String, default: '' },
    imageHash: { type: String, default: '' },
    // What the AI provider has checked, for the text and photos the hashes name: an unchanged part isn't sent again.
    aiChecked: {
      text: { type: Boolean, default: false },
      images: { type: Boolean, default: false },
      // Copied-photo detection compared these photos (docs/COPIED_PHOTOS.md).
      photos: { type: Boolean, default: false },
      // The AI product review (docs/AI_MODERATION_QUEUE.md) read this text and these photos (reviewHash).
      review: { type: Boolean, default: false },
    },
    // The content the AI review read (moderationOrchestrator reviewHash): an unchanged listing isn't reviewed again.
    reviewHash: { type: String, default: '' },
    // The unified risk of the last check (docs/AI_MODERATION_QUEUE.md) and its full result.
    riskScore: { type: Number, default: null },
    riskLevel: { type: String, enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL', null], default: null },
    lastResult: { type: mongoose.Schema.Types.ObjectId, ref: 'ModerationResult', default: null },
    // The listing was live (approved) before this edit: kept live if the provider fails and the rules found nothing.
    wasApproved: { type: Boolean, default: false },
    // The listing's first check (a new product).
    firstCheck: { type: Boolean, default: true },
    processingMs: { type: Number, default: null },
    submittedAt: { type: Date, default: Date.now },
    checkedAt: { type: Date, default: null },
    // The background check (provider). Taken by one worker at a time; a newer edit (rev) makes it start over.
    job: {
      due: { type: Boolean, default: false },
      // What the provider still has to read: the text, the photos, or both.
      text: { type: Boolean, default: false },
      images: { type: Boolean, default: false },
      photos: { type: Boolean, default: false },
      // The AI product review still has to read the listing.
      review: { type: Boolean, default: false },
      // An admin's re-analysis: the AI reviews the listing afresh instead of reusing an earlier review.
      fresh: { type: Boolean, default: false },
      // The ModerationJob this is (its jobId) and how soon it is taken: 1 (high) to 9 (low).
      jobId: { type: String, default: null },
      priority: { type: Number, default: 5 },
      attempts: { type: Number, default: 0 },
      retryAt: { type: Date, default: null },
      lockedUntil: { type: Date, default: null },
      lockToken: { type: String, default: null },
      lastError: { type: String, default: null },
    },
  },
  { timestamps: true },
);

listingModerationSchema.index({ product: 1 }, { unique: true });
// The admin queue: by status, newest first; and a seller's listings.
listingModerationSchema.index({ status: 1, submittedAt: -1 });
listingModerationSchema.index({ seller: 1, status: 1 });
listingModerationSchema.index({ categories: 1, submittedAt: -1 });
// The background worker: the few listings still to check.
listingModerationSchema.index({ 'job.retryAt': 1 }, { partialFilterExpression: { 'job.due': true }, name: 'moderation_job_due' });
// The same, highest priority first (docs/AI_MODERATION_QUEUE.md).
listingModerationSchema.index({ 'job.priority': 1, 'job.retryAt': 1 }, { partialFilterExpression: { 'job.due': true }, name: 'moderation_job_priority' });
listingModerationSchema.index({ riskLevel: 1, submittedAt: -1 });
// Descriptions copied across sellers.
listingModerationSchema.index({ descriptionHash: 1 }, { partialFilterExpression: { descriptionHash: { $gt: '' } } });

export default mongoose.model('ListingModeration', listingModerationSchema);
