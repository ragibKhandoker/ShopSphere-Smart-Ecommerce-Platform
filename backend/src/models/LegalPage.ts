import mongoose from 'mongoose';

// A legal or company page (docs/LEGAL_PAGES.md). The top-level texts are the admins' working draft; `published` is what
// visitors see, copied from the draft in one step when an admin publishes it. So editing never changes the live page,
// and a draft can never leak: public code only reads `published`. Content is plain text, never HTML.

export const LEGAL_PAGE_STATUSES = ['draft', 'published', 'archived'] as const;
export const LEGAL_TITLE_MAX = 120;
export const LEGAL_DESCRIPTION_MAX = 300;
export const LEGAL_CONTENT_MAX = 60_000;
export const LEGAL_SEO_TITLE_MAX = 70;
export const LEGAL_SEO_DESCRIPTION_MAX = 170;

/** The six pages every shop has, at their own address. They can't be deleted, only archived. */
export const SYSTEM_PAGES = ['about', 'contact', 'privacy-policy', 'return-refund-policy', 'terms-and-conditions', 'seller-policy'] as const;
export type SystemPage = (typeof SYSTEM_PAGES)[number];

/** Pages that show something even before they are published: the contact form and the built-in privacy notice. */
export const ALWAYS_OPEN_LEGAL_SLUGS: string[] = ['contact', 'privacy-policy'];

/** The policies people agree to when they sign up, and who does. */
export const ACCEPTED_BY: Record<string, 'everyone' | 'sellers'> = {
  'terms-and-conditions': 'everyone',
  'privacy-policy': 'everyone',
  'seller-policy': 'sellers',
};

export const isSystemPage = (slug: string) => (SYSTEM_PAGES as readonly string[]).includes(slug);

/** Its address on the website. */
export const legalPath = (slug: string) => (isSystemPage(slug) ? `/${slug}` : `/legal/${slug}`);

const user = { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null };

/** What a published version consists of. The texts are as shown: placeholders already filled in. */
export const publishedTexts = {
  version: { type: Number, required: true, min: 1 },
  title: { type: String, required: true },
  description: { type: String, default: '' },
  content: { type: String, required: true },
  seoTitle: { type: String, default: '' },
  seoDescription: { type: String, default: '' },
  // The draft it was made from, placeholders and all: to restore it, and to notice when a fact has changed since.
  sourceTitle: { type: String, required: true },
  sourceDescription: { type: String, default: '' },
  sourceContent: { type: String, required: true },
  changeNote: { type: String, default: '', maxlength: 300 },
  // People who agreed to an earlier version are asked again.
  requiresAcceptance: { type: Boolean, default: false },
  publishedAt: { type: Date, required: true },
  publishedBy: user,
};

const legalPageSchema = new mongoose.Schema(
  {
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    title: { type: String, required: true, trim: true, maxlength: LEGAL_TITLE_MAX },
    description: { type: String, default: '', trim: true, maxlength: LEGAL_DESCRIPTION_MAX },
    content: { type: String, required: true, maxlength: LEGAL_CONTENT_MAX },
    seoTitle: { type: String, default: '', trim: true, maxlength: LEGAL_SEO_TITLE_MAX },
    seoDescription: { type: String, default: '', trim: true, maxlength: LEGAL_SEO_DESCRIPTION_MAX },
    status: { type: String, enum: LEGAL_PAGE_STATUSES, default: 'draft', index: true },
    // The latest published version. 0: never published.
    version: { type: Number, default: 0, min: 0 },
    publishedAt: { type: Date, default: null },
    published: { type: new mongoose.Schema(publishedTexts, { _id: false }), default: null },
    // The oldest version that still counts as agreed to: the latest one published with requiresAcceptance.
    acceptFrom: { type: Number, default: 0 },
    hasDraftChanges: { type: Boolean, default: true },
    revision: { type: Number, default: 1 },
    updatedBy: user,
  },
  { timestamps: true },
);

export default mongoose.model('LegalPage', legalPageSchema);
