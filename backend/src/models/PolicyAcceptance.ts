import mongoose from 'mongoose';

// Somebody agreed to one version of a policy (docs/LEGAL_PAGES.md). Written only when they did so themselves: by ticking
// the box on the sign-up form, or by pressing Accept. No row means they haven't.
export const ACCEPTANCE_CONTEXTS = ['registration', 'policy_update'] as const;

const policyAcceptanceSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  policySlug: { type: String, required: true },
  policyVersion: { type: Number, required: true, min: 1 },
  acceptedAt: { type: Date, required: true },
  acceptanceContext: { type: String, enum: ACCEPTANCE_CONTEXTS, required: true },
});

policyAcceptanceSchema.index({ userId: 1, policySlug: 1, policyVersion: 1 }, { unique: true });
policyAcceptanceSchema.index({ policySlug: 1, policyVersion: 1 });

export default mongoose.model('PolicyAcceptance', policyAcceptanceSchema);
