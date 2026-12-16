import mongoose from 'mongoose';

// Product Q&A (docs/PRODUCT_QA.md). One customer question about one product, and the answer of the product's
// seller, or of the ShopSphere team for its own products (seller: null). Plain text only.
//
// Questions are never deleted because nobody wants to answer them: a moderator can hide a question or an
// answer (hidden / answerHidden), and every moderation is kept in `moderation`.

export const QUESTION_STATUSES = ['pending', 'answered'] as const;
export const MODERATION_ACTIONS = ['hide_question', 'restore_question', 'hide_answer', 'restore_answer', 'dismiss_reports'] as const;
export const QUESTION_MIN = 10;
export const QUESTION_MAX = 1000;
export const ANSWER_MIN = 5;
export const ANSWER_MAX = 2000;
/** Earlier versions of an answer kept, newest last. */
export const REVISIONS_KEPT = 20;

const revisionSchema = new mongoose.Schema(
  { answer: { type: String, required: true }, by: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }, at: { type: Date, required: true } },
  { _id: false },
);

const moderationSchema = new mongoose.Schema(
  {
    action: { type: String, enum: MODERATION_ACTIONS, required: true },
    by: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    note: { type: String, default: '', maxlength: 500 },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

const productQuestionSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, immutable: true },
    /** Who answers: the product's seller when it was asked; null for ShopSphere's own products. */
    seller: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    customer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    /** Kept, so the seller's list still says what it was about after the product is deleted. */
    productTitle: { type: String, required: true },
    productImage: { type: String, default: '' },
    question: { type: String, required: true, minlength: QUESTION_MIN, maxlength: QUESTION_MAX, immutable: true },
    status: { type: String, enum: QUESTION_STATUSES, default: 'pending' },
    answer: { type: String, default: '', maxlength: ANSWER_MAX },
    /** The seller or admin who answered last. */
    answeredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    answeredAt: { type: Date, default: null },
    answerUpdatedAt: { type: Date, default: null },
    isEdited: { type: Boolean, default: false },
    answerRevisions: { type: [revisionSchema], default: [] },
    /** Accounts that found it helpful: one vote each. Never sent to the browser, only the count. */
    helpfulVotes: { type: [mongoose.Schema.Types.ObjectId], default: [], select: false },
    helpfulCount: { type: Number, default: 0, min: 0 },
    hidden: { type: Boolean, default: false },
    answerHidden: { type: Boolean, default: false },
    /** Reports nobody has looked at yet. */
    openReports: { type: Number, default: 0, min: 0 },
    moderation: { type: [moderationSchema], default: [] },
  },
  { timestamps: true },
);

// The product page: its visible questions, newest first.
productQuestionSchema.index({ product: 1, hidden: 1, createdAt: -1 });
productQuestionSchema.index({ product: 1, status: 1, createdAt: -1 });
// Seller Center: the seller's questions by status and date.
productQuestionSchema.index({ seller: 1, status: 1, createdAt: -1 });
productQuestionSchema.index({ seller: 1, createdAt: -1 });
// The customer's own questions.
productQuestionSchema.index({ customer: 1, createdAt: -1 });
// Admin: reported content.
productQuestionSchema.index({ openReports: -1, updatedAt: -1 });
productQuestionSchema.index({ createdAt: -1 });

export default mongoose.model('ProductQuestion', productQuestionSchema);
