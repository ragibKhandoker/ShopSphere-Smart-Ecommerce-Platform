import mongoose from 'mongoose';

// One evaluation case of Smart search (docs/ASSISTANT_EVALUATION.md): a test query, the products that should come
// back (with graded relevance) and what a fitting product looks like (categories, attribute words, a price cap),
// for the deterministic intent check. Made by admins; never created from shopper data.

export const EVALUATION_PRIORITIES = ['high', 'medium', 'low'] as const;

const expectedProductSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    /** 1 slightly relevant, 2 relevant, 3 highly relevant. */
    grade: { type: Number, required: true, enum: [1, 2, 3] },
  },
  { _id: false },
);

const evaluationCaseSchema = new mongoose.Schema(
  {
    dataset: { type: mongoose.Schema.Types.ObjectId, ref: 'EvaluationDataset', required: true },
    /** Readable, unique in the dataset: TC-001. */
    caseId: { type: String, required: true, maxlength: 20 },
    query: { type: String, required: true, trim: true, maxlength: 200 },
    queryCategory: { type: String, default: 'general', trim: true, lowercase: true, maxlength: 40 },
    expectedProducts: { type: [expectedProductSchema], default: [] },
    expectedCategories: { type: [String], default: [] },
    expectedAttributes: { type: [String], default: [] },
    expectedIntent: { type: String, default: '', maxlength: 300 },
    maxPrice: { type: Number, default: null, min: 0 },
    minRelevance: { type: Number, default: 0.5, min: 0, max: 1 },
    judgeByMetadata: { type: Boolean, default: false },
    priority: { type: String, enum: EVALUATION_PRIORITIES, default: 'medium' },
    active: { type: Boolean, default: true },
  },
  { timestamps: true },
);

evaluationCaseSchema.index({ dataset: 1, caseId: 1 }, { unique: true });
evaluationCaseSchema.index({ dataset: 1, active: 1, queryCategory: 1, priority: 1 });

export default mongoose.model('EvaluationCase', evaluationCaseSchema);
