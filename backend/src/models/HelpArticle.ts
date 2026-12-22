import mongoose from 'mongoose';

// A Help Center article (docs/AI_TOOL_BASED_ANSWERS.md). Admins write and publish them; customers and the shopping
// assistant only ever see published ones. `content` is plain text: blank lines between paragraphs, "- " for list
// items, never HTML, so nothing an author types can run in a browser.

export const HELP_ARTICLE_STATUSES = ['draft', 'published'] as const;
export const HELP_ARTICLE_CATEGORIES = ['ordering', 'shipping', 'payment', 'returns', 'cancellations', 'account', 'selling', 'privacy', 'general'] as const;
export const HELP_CATEGORY_LABELS: Record<(typeof HELP_ARTICLE_CATEGORIES)[number], string> = {
  ordering: 'Ordering',
  shipping: 'Shipping & delivery',
  payment: 'Payment',
  returns: 'Returns & refunds',
  cancellations: 'Cancellations',
  account: 'Account & security',
  selling: 'Selling on ShopSphere',
  privacy: 'Privacy',
  general: 'General',
};

export const HELP_TITLE_MAX = 150;
export const HELP_CONTENT_MAX = 20_000;
export const HELP_TAGS_MAX = 12;

const helpArticleSchema = new mongoose.Schema(
  {
    title: { type: String, required: true, trim: true, maxlength: HELP_TITLE_MAX },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    content: { type: String, required: true, maxlength: HELP_CONTENT_MAX },
    category: { type: String, enum: HELP_ARTICLE_CATEGORIES, required: true, default: 'general' },
    tags: { type: [String], default: [] },
    status: { type: String, enum: HELP_ARTICLE_STATUSES, default: 'draft' },
    publishedAt: { type: Date, default: null },
    // Empty for the starter articles the shop came with.
    lastUpdatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    // Starter articles: their key, so they are never added twice.
    starterKey: { type: String },
  },
  { timestamps: true },
);

// The Help Center: published articles by category, newest change first.
helpArticleSchema.index({ status: 1, category: 1, updatedAt: -1 });
helpArticleSchema.index({ starterKey: 1 }, { unique: true, partialFilterExpression: { starterKey: { $type: 'string' } } });

export default mongoose.model('HelpArticle', helpArticleSchema);
