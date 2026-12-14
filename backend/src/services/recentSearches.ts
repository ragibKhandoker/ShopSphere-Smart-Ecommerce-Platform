// The search history of an account. `userId` always comes from the verified access token
// (authMiddleware), and every query has it: nobody can reach the history of someone else.
import type { RecentSearch } from '@shopsphere/shared';
import mongoose from 'mongoose';
import RecentSearchModel, { MAX_RECENT_SEARCHES } from '../models/RecentSearch.ts';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { normalizeKeyword } from '../utils/searchKeyword.ts';

/** Newest first. */
export const listRecent = async (userId: string): Promise<BeforeJson<RecentSearch>[]> => {
  const docs = await RecentSearchModel.find({ userId }).sort({ searchedAt: -1 }).limit(MAX_RECENT_SEARCHES).lean();
  return docs.map((d) => ({ id: String(d._id), keyword: d.keyword, searchedAt: d.searchedAt }));
};

/**
 * Puts searches at the top of the history, the first one highest. One that is there already moves up and
 * takes the new spelling. What no longer fits is deleted.
 */
export const saveRecent = async (userId: string, keywords: string[]) => {
  const wanted = new Map<string, string>();
  for (const keyword of keywords) {
    const normalized = normalizeKeyword(keyword);
    if (normalized && !wanted.has(normalized)) wanted.set(normalized, keyword);
  }
  if (!wanted.size) return;

  const now = Date.now();
  const write = () =>
    RecentSearchModel.bulkWrite(
      [...wanted].slice(0, MAX_RECENT_SEARCHES).map(([normalizedKeyword, keyword], i) => ({
        updateOne: {
          filter: { userId: new mongoose.Types.ObjectId(userId), normalizedKeyword },
          // A millisecond apart, so they keep their order.
          update: { $set: { keyword, searchedAt: new Date(now - i) } },
          upsert: true,
        },
      })),
      { ordered: false },
    );
  // The same new term from two tabs at once: one insert loses, and finds the other's the second time.
  await write().catch((err) => {
    if (err?.code !== 11000) throw err;
    return write();
  });

  const extra = await RecentSearchModel.find({ userId }).sort({ searchedAt: -1 }).skip(MAX_RECENT_SEARCHES).select('_id').lean();
  if (extra.length) await RecentSearchModel.deleteMany({ userId, _id: { $in: extra.map((d) => d._id) } });
};

export const removeRecent = (userId: string, id: string) => RecentSearchModel.deleteOne({ userId, _id: id });

export const clearRecent = (userId: string) => RecentSearchModel.deleteMany({ userId });
