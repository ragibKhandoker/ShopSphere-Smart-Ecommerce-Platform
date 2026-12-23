import mongoose from 'mongoose';
import { STRATEGIES } from './EvaluationRun.ts';

// One case of one run with one strategy (docs/ASSISTANT_EVALUATION.md): what the real search returned and how it
// scored. Products are kept as ids with their rank and grade (names are looked up when shown), plus the query and
// expectations as they were at run time, so a later edit of the case doesn't change past results.

const retrievedSchema = new mongoose.Schema(
  {
    product: { type: mongoose.Schema.Types.ObjectId, required: true },
    rank: { type: Number, required: true },
    grade: { type: Number, required: true, enum: [0, 1, 2, 3] },
    fitsIntent: { type: Boolean, default: false },
    score: { type: Number, default: 0 },
  },
  { _id: false },
);

const evaluationResultSchema = new mongoose.Schema(
  {
    run: { type: mongoose.Schema.Types.ObjectId, ref: 'EvaluationRun', required: true },
    case: { type: mongoose.Schema.Types.ObjectId, ref: 'EvaluationCase', required: true },
    caseRef: { type: String, required: true },
    strategy: { type: String, enum: STRATEGIES, required: true },
    query: { type: String, required: true },
    expectedProducts: { type: [{ product: mongoose.Schema.Types.ObjectId, grade: Number, _id: false }], default: [] },
    /** The top 10 returned. */
    retrieved: { type: [retrievedSchema], default: [] },
    metrics: {
      precision3: Number,
      precision5: Number,
      precision10: Number,
      recall3: { type: Number, default: null },
      recall5: { type: Number, default: null },
      recall10: { type: Number, default: null },
      f1: { type: Number, default: null },
      reciprocalRank: Number,
      ndcg5: { type: Number, default: null },
      ndcg10: { type: Number, default: null },
      hit: Boolean,
    },
    intent: {
      score: { type: Number, default: null },
      mismatchedCategories: { type: [String], default: [] },
    },
    latencyMs: { type: Number, required: true, min: 0 },
    searchMode: { type: String, default: null },
    fallbackUsed: { type: Boolean, default: false },
    fallbackReason: { type: String, default: null },
    /** Where meaning failed (readiness / embedding / vector), for the failure rates. */
    errorStage: { type: String, default: null },
    totalResults: { type: Number, default: 0 },
    passed: { type: Boolean, required: true },
    failureReason: { type: String, default: null },
    error: { type: String, default: null, maxlength: 300 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, versionKey: false },
);

evaluationResultSchema.index({ run: 1, strategy: 1, passed: 1 });
evaluationResultSchema.index({ run: 1, case: 1, strategy: 1 }, { unique: true });

export default mongoose.model('EvaluationResult', evaluationResultSchema);
