import mongoose from 'mongoose';

/** One person's searches for the same term count once in this many hours. */
const COUNT_AGAIN_AFTER_HOURS = 24;

// "This visitor's search for this term has been counted." Deleted after a day. The visitor and the
// network are keyed hashes (utils/searchVisitor.ts): no account id or IP address is stored.
const searchClaimSchema = new mongoose.Schema({
  visitor: { type: String, required: true },
  /** Guests only. */
  network: String,
  normalizedKeyword: { type: String, required: true },
  createdAt: { type: Date, default: Date.now, required: true },
});

searchClaimSchema.index({ visitor: 1, normalizedKeyword: 1 }, { unique: true });
searchClaimSchema.index({ network: 1, normalizedKeyword: 1 }, { partialFilterExpression: { network: { $exists: true } } });
searchClaimSchema.index({ createdAt: 1 }, { expireAfterSeconds: COUNT_AGAIN_AFTER_HOURS * 3600 });

export default mongoose.model('SearchClaim', searchClaimSchema);
