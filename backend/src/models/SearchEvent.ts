import mongoose from 'mongoose';

// One counted search and what it found (docs/PRODUCT_DISCOVERY_ANALYTICS.md), behind failed-search analytics. Only with
// the visitor's analytics consent; one per searcher, search and filters per day (SearchClaim). The API worked out the
// result count itself. No account id, name, address or IP address: the searcher is a keyed hash (utils/visitor.ts),
// so searches can be told apart from each other but not traced back to a person. Searches that look like personal
// details (an email address, a phone number) are never stored. Deleted after SEARCH_EVENT_DAYS.
//
// This is a log of searches, not a second list of search terms: the popular searches stay in SearchAnalytics.

export const SEARCH_STATUSES = ['successful', 'failed'] as const;
export const SEARCH_PLATFORMS = ['desktop', 'mobile', 'tablet'] as const;

const searchEventSchema = new mongoose.Schema(
  {
    /** Cleaned (spaces, control characters), as it was typed. */
    query: { type: String, required: true, maxlength: 80 },
    /** In small letters, extra spaces and character variants removed: what makes two searches the same. */
    normalizedQuery: { type: String, required: true, maxlength: 80 },
    /** Keyed hash of the account or the guest cookie. */
    searcher: { type: String, required: true },
    signedIn: { type: Boolean, default: false },
    at: { type: Date, default: Date.now, required: true },
    resultCount: { type: Number, required: true, min: 0 },
    status: { type: String, enum: SEARCH_STATUSES, required: true },
    /** The filters the results were shown with (category slugs, brands, price, rating, stock, deals). */
    filters: { type: mongoose.Schema.Types.Mixed, default: undefined },
    /** The category filtered by; else that of the best-selling product its words find; else one whose name it contains. */
    category: { type: mongoose.Schema.Types.ObjectId, ref: 'Category', default: null },
    /** The shops whose listed products the search's words find, filters left aside (up to 20). */
    sellers: { type: [mongoose.Schema.Types.ObjectId], ref: 'User', default: undefined },
    /** The brands filtered by, in small letters. */
    brands: { type: [String], default: undefined },
    platform: { type: String, enum: SEARCH_PLATFORMS, required: true },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);

searchEventSchema.index({ at: 1, status: 1 });
searchEventSchema.index({ status: 1, normalizedQuery: 1, at: 1 });
searchEventSchema.index({ category: 1, at: 1 });
searchEventSchema.index({ sellers: 1, at: 1 });
searchEventSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model('SearchEvent', searchEventSchema);
