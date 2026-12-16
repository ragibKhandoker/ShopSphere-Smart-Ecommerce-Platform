import mongoose from 'mongoose';

// A customer's report of a question or an answer that shouldn't be there (docs/PRODUCT_QA.md). One per account
// per question and target. Kept after it is handled: the moderation record of what was reported and why.

export const REPORT_REASONS = ['spam', 'offensive', 'irrelevant', 'misleading', 'other'] as const;
export const REPORT_TARGETS = ['question', 'answer'] as const;

const questionReportSchema = new mongoose.Schema(
  {
    question: { type: mongoose.Schema.Types.ObjectId, ref: 'ProductQuestion', required: true, immutable: true },
    target: { type: String, enum: REPORT_TARGETS, required: true, immutable: true },
    reporter: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
    reason: { type: String, enum: REPORT_REASONS, required: true },
    note: { type: String, default: '', maxlength: 500 },
    /** open until an admin acts on the question; then resolved (content hidden) or dismissed. */
    status: { type: String, enum: ['open', 'resolved', 'dismissed'], default: 'open' },
    handledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    handledAt: { type: Date, default: null },
  },
  { timestamps: true },
);

questionReportSchema.index({ question: 1, target: 1, reporter: 1 }, { unique: true });
questionReportSchema.index({ question: 1, status: 1, createdAt: -1 });
questionReportSchema.index({ reporter: 1 });

export default mongoose.model('QuestionReport', questionReportSchema);
