import mongoose from 'mongoose';

/** A term nobody searched for in this long is forgotten. */
const FORGET_AFTER_DAYS = 180;

// How often each term is searched for, by everyone together. Nothing here says who searched.
const searchAnalyticsSchema = new mongoose.Schema(
  {
    // The first spelling it was searched with, for showing.
    keyword: { type: String, required: true },
    normalizedKeyword: { type: String, required: true, unique: true },
    /** Every counted search, ever. */
    searchCount: { type: Number, default: 0 },
    /** What the popular list is sorted by: searchCount with older searches weighing less. See services/popularSearches.ts. */
    trendScore: { type: Number, required: true },
    lastSearchedAt: { type: Date, required: true },
  },
  { timestamps: true },
);

searchAnalyticsSchema.index({ trendScore: -1, searchCount: -1 });
searchAnalyticsSchema.index({ lastSearchedAt: 1 }, { expireAfterSeconds: FORGET_AFTER_DAYS * 86_400 });

export default mongoose.model('SearchAnalytics', searchAnalyticsSchema, 'searchanalytics');
