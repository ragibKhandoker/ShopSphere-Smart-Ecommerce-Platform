import mongoose from 'mongoose';

// One run of the Smart search evaluation suite (docs/ASSISTANT_EVALUATION.md): which cases, with which strategies,
// its progress, and when done the figures per strategy, performance violations and the comparison with the baseline.
// Runs in the background (services/assistantEvaluation/runner.ts): a server claims a queued run with a lock it keeps
// renewing; a run whose server went away is marked failed.

export const RUN_STATUSES = ['queued', 'running', 'completed', 'failed', 'cancelled'] as const;
export const STRATEGIES = ['semantic', 'keyword', 'hybrid'] as const;

const evaluationRunSchema = new mongoose.Schema(
  {
    dataset: { type: mongoose.Schema.Types.ObjectId, ref: 'EvaluationDataset', required: true },
    label: { type: String, default: '', maxlength: 80 },
    strategies: { type: [String], enum: STRATEGIES, required: true },
    /** { type: 'all' } | { type: 'cases', caseIds } | { type: 'category', queryCategory } | { type: 'priority', priority } */
    selection: { type: mongoose.Schema.Types.Mixed, required: true },
    /** The cases chosen when the run was made, in order. */
    cases: { type: [mongoose.Schema.Types.ObjectId], ref: 'EvaluationCase', default: [] },
    k: { type: Number, required: true, min: 1, max: 10 },
    useHints: { type: Boolean, default: true },
    status: { type: String, enum: RUN_STATUSES, default: 'queued' },
    progress: {
      done: { type: Number, default: 0 },
      total: { type: Number, default: 0 },
    },
    /** EvaluationMetrics per strategy. */
    metrics: { type: mongoose.Schema.Types.Mixed, default: {} },
    thresholds: { type: mongoose.Schema.Types.Mixed, required: true },
    violations: { type: [mongoose.Schema.Types.Mixed], default: [] },
    regression: { type: [mongoose.Schema.Types.Mixed], default: [] },
    /** The search settings when the run started (SearchConfigSnapshot). */
    config: { type: mongoose.Schema.Types.Mixed, default: null },
    /** Products' count and last change at the start and end: they differ when the catalogue changed meanwhile. */
    catalogAtStart: { type: String, default: null },
    catalogAtEnd: { type: String, default: null },
    error: { type: String, default: null, maxlength: 500 },
    cancelRequested: { type: Boolean, default: false },
    /** The server working on it: its lock, renewed while it runs. */
    lockToken: { type: String, default: null },
    lockedUntil: { type: Date, default: null },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

evaluationRunSchema.index({ status: 1, createdAt: 1 });
evaluationRunSchema.index({ dataset: 1, createdAt: -1 });
evaluationRunSchema.index({ dataset: 1, status: 1, completedAt: -1 });

export default mongoose.model('EvaluationRun', evaluationRunSchema);
