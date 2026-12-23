import mongoose from 'mongoose';

// A set of evaluation cases for Smart search (docs/ASSISTANT_EVALUATION.md): e.g. "Core catalogue" or "Budget queries".
// Runs and baselines belong to a dataset, so results are only ever compared on the same cases.

const evaluationDatasetSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, default: '', maxlength: 500 },
    /** Numbers the next case's readable id (TC-001, TC-002...). Only ever goes up. */
    nextCaseNumber: { type: Number, default: 1, min: 1 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

evaluationDatasetSchema.index({ name: 1 }, { unique: true, collation: { locale: 'en', strength: 2 } });

export default mongoose.model('EvaluationDataset', evaluationDatasetSchema);
