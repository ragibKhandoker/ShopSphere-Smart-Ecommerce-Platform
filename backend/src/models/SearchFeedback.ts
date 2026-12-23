import mongoose from 'mongoose';
import { FEEDBACK_RATINGS, SEARCH_MODES } from './SemanticSearchEvent.ts';

// "Was this search helpful?" (docs/SEARCH_ANALYTICS.md): one answer per search (SemanticSearchEvent.searchId).
// Sending again changes it. Guests and signed-in shoppers alike; feedback on a signed-in search only from that
// account. The comment is plain text without HTML, email addresses or phone numbers, at most 500 characters.
// Deleted with the searches, after SEARCH_ANALYTICS_RETENTION_DAYS.

export const FEEDBACK_REASONS = ['relevant', 'found_it', 'not_relevant', 'not_found', 'too_many_unrelated', 'inaccurate', 'other'] as const;

const searchFeedbackSchema = new mongoose.Schema(
  {
    searchId: { type: String, required: true },
    rating: { type: String, enum: FEEDBACK_RATINGS, required: true },
    reason: { type: String, enum: [...FEEDBACK_REASONS, null], default: null },
    comment: { type: String, default: null, maxlength: 500 },
    /** Copied from the search, so the feedback list needs no join (and stays right if the search is deleted first). */
    query: { type: String, default: null, maxlength: 200 },
    searchMode: { type: String, enum: SEARCH_MODES, required: true },
    fallbackUsed: { type: Boolean, default: false },
    resultCount: { type: Number, default: 0, min: 0 },
    /** Keyed hash of the signed-in account that sent it; null for guests. */
    owner: { type: String, default: null },
    /** When the search was made: feedback is counted in the search's period (as on the overview). */
    searchedAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true, versionKey: false },
);

searchFeedbackSchema.index({ searchId: 1 }, { unique: true });
searchFeedbackSchema.index({ searchedAt: 1 });
searchFeedbackSchema.index({ rating: 1, searchedAt: 1 });
searchFeedbackSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('SearchFeedback', searchFeedbackSchema);
