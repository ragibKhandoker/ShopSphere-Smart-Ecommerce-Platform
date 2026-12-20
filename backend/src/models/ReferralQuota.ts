import mongoose from 'mongoose';

// Counts invitations for a limit (services/referralQuota.ts). `_id` says what is counted:
//
//   day:<user id>:<2026-12-31>   what one customer sent on one day in Bangladesh
//   to:<hash of the address>     what one address was sent lately, by anyone (not the address itself)
//
// Every invitation takes its place in `uses` in one atomic update that only works while there is room, so
// requests at the same moment can't go over a limit. Rows delete themselves when they no longer matter.
const referralQuotaSchema = new mongoose.Schema({
  _id: { type: String, required: true },
  uses: { type: [{ at: { type: Date, required: true } }], default: [] },
  expiresAt: { type: Date, required: true },
});

referralQuotaSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('ReferralQuota', referralQuotaSchema);
