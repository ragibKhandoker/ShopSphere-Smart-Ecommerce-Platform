import mongoose from 'mongoose';

/** Most searches kept per account, and shown. */
export const MAX_RECENT_SEARCHES = 8;

// One search term of one account. Searching for it again moves it to the top (searchedAt).
const recentSearchSchema = new mongoose.Schema(
  {
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    // As it was typed, for showing. normalizedKeyword is what makes two searches the same.
    keyword: { type: String, required: true },
    normalizedKeyword: { type: String, required: true },
    searchedAt: { type: Date, required: true },
  },
  { timestamps: true },
);

// The database itself refuses the same term twice for one account.
recentSearchSchema.index({ userId: 1, normalizedKeyword: 1 }, { unique: true });
recentSearchSchema.index({ userId: 1, searchedAt: -1 });

export default mongoose.model('RecentSearch', recentSearchSchema);
