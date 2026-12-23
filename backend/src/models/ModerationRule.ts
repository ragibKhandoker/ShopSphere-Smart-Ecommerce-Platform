import mongoose from 'mongoose';

// A listing moderation rule (docs/LISTING_MODERATION.md). Built-in rules (system) are created from
// services/listingModeration/defaultRules.ts the first time they are needed; admins can tune them and turn them off,
// never delete them. Custom rules are keyword lists or patterns written by admins.

export const MODERATION_CATEGORIES = ['spam', 'abuse', 'banned', 'restricted', 'misleading', 'fraud', 'duplicate', 'manipulation'] as const;
export const MODERATION_SEVERITIES = ['low', 'medium', 'high', 'critical'] as const;
export const MODERATION_ACTIONS = ['allow', 'flag', 'review', 'reject'] as const;
export const DETECTION_TYPES = ['keywords', 'pattern', 'builtin'] as const;
export const MODERATION_ANALYZERS = [
  'keyword_stuffing',
  'formatting',
  'promotional_phrases',
  'repetitive_content',
  'link_shortener',
  'external_links',
  'phishing_links',
  'payment_links',
  'contact_info',
  'duplicate_listing',
  'copied_description',
  'price_anomaly',
  'inflated_discount',
  'ai_text',
  'ai_image',
  'copied_photo',
  'own_photo_duplicate',
  'price_risk_high',
  'price_risk_medium',
  'ai_review',
  'ai_category_mismatch',
] as const;
export const MODERATION_FIELDS = ['title', 'brand', 'category', 'description', 'highlights', 'tags', 'sku', 'price', 'images'] as const;

const requirementsSchema = new mongoose.Schema(
  {
    sellerVerification: { type: Boolean, default: false },
    documentation: { type: [String], default: [] },
    adminApproval: { type: Boolean, default: true },
  },
  { _id: false },
);

const moderationRuleSchema = new mongoose.Schema(
  {
    // Readable, stable id: SPAM-STUFFING, BAN-DRUGS, CUSTOM-001...
    ruleId: { type: String, required: true, trim: true, uppercase: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    category: { type: String, enum: MODERATION_CATEGORIES, required: true },
    description: { type: String, default: '', maxlength: 1000 },
    severity: { type: String, enum: MODERATION_SEVERITIES, required: true },
    detectionType: { type: String, enum: DETECTION_TYPES, required: true },
    analyzer: { type: String, enum: [...MODERATION_ANALYZERS, null], default: null },
    keywords: { type: [String], default: [] },
    patterns: { type: [String], default: [] },
    exceptions: { type: [String], default: [] },
    productTypes: { type: [String], default: [] },
    contextCategories: { type: [String], default: [] },
    fields: { type: [String], enum: MODERATION_FIELDS, default: [] },
    threshold: { type: Number, default: 0.5, min: 0, max: 1 },
    action: { type: String, enum: MODERATION_ACTIONS, required: true },
    enabled: { type: Boolean, default: true },
    system: { type: Boolean, default: false },
    protected: { type: Boolean, default: false },
    archived: { type: Boolean, default: false },
    policyReference: { type: String, default: '', maxlength: 200 },
    // What the seller is told when it matches: generic, never the keywords themselves.
    sellerMessage: { type: String, default: '', maxlength: 500 },
    requirements: { type: requirementsSchema, default: null },
    // The built-in definition's version this rule was made from (defaultRules.ts).
    systemVersion: { type: Number, default: 0 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

moderationRuleSchema.index({ ruleId: 1 }, { unique: true });
moderationRuleSchema.index({ enabled: 1, archived: 1 });
moderationRuleSchema.index({ category: 1 });

export default mongoose.model('ModerationRule', moderationRuleSchema);
