import mongoose from 'mongoose';
import { STRATEGIES } from './EvaluationRun.ts';

// A known-good run of a dataset with one strategy (docs/ASSISTANT_EVALUATION.md): later runs are compared with it to
// find regressions. Only an admin saves one, and saving a worse one needs a confirmation (force). One active baseline
// per dataset and strategy; older ones stay as history.

const evaluationBaselineSchema = new mongoose.Schema(
  {
    dataset: { type: mongoose.Schema.Types.ObjectId, ref: 'EvaluationDataset', required: true },
    run: { type: mongoose.Schema.Types.ObjectId, ref: 'EvaluationRun', required: true },
    strategy: { type: String, enum: STRATEGIES, required: true },
    label: { type: String, default: '', maxlength: 80 },
    /** A copy of the run's metrics for the strategy: the run may be deleted later. */
    metrics: { type: mongoose.Schema.Types.Mixed, required: true },
    config: { type: mongoose.Schema.Types.Mixed, default: null },
    active: { type: Boolean, default: true },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

evaluationBaselineSchema.index({ dataset: 1, strategy: 1, active: 1 });
// At most one active baseline per dataset and strategy.
evaluationBaselineSchema.index({ dataset: 1, strategy: 1 }, { unique: true, partialFilterExpression: { active: true } });

export default mongoose.model('EvaluationBaseline', evaluationBaselineSchema);
