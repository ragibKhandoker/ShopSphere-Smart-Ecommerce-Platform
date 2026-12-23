import type { SearchFeedbackReason, SearchFeedbackRating } from '@shopsphere/shared';
import { searchAnalyticsConfig } from '../../config/searchAnalytics.ts';
import SearchFeedback from '../../models/SearchFeedback.ts';
import { withoutTags } from '../../validators/commonValidator.ts';
import { findSearchEvent, setSearchEventFeedback } from './recorder.ts';

// "Was this search helpful?" (docs/SEARCH_ANALYTICS.md): one answer per search, changed by sending again.

export const COMMENT_MAX = 500;

const EMAIL_RE = /[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+/g;
/** 7 digits or more, with spaces, dots, dashes or brackets between them: a phone, card or account number. */
const LONG_NUMBER_RE = /\+?\(?\d(?:[\s.()-]*\d){6,}/g;

/** A comment fit to keep: no HTML, no email addresses or phone numbers, one line of single spaces, ≤ 500. Empty: null. */
export const cleanComment = (comment: string | undefined | null): string | null => {
  if (!comment) return null;
  const text = withoutTags(comment)
    .replace(EMAIL_RE, '[email removed]')
    .replace(LONG_NUMBER_RE, '[number removed]')
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim()
    .slice(0, COMMENT_MAX);
  return text || null;
};

export type FeedbackOutcome = { ok: true; updated: boolean } | { ok: false; why: 'not_found' | 'expired' };

export interface FeedbackInput {
  searchId: string;
  rating: SearchFeedbackRating;
  reason?: SearchFeedbackReason;
  comment?: string;
}

/**
 * Keeps the feedback, or changes the earlier one for the same search. `owner`: the requester's keyed hash when
 * signed in. A signed-in search takes feedback only from its own account; a stranger gets not_found, as for an
 * unknown id (whether a search exists isn't told). Guests' searches are protected by their id: random, and only
 * ever given to the searcher.
 */
export const submitSearchFeedback = async ({ searchId, rating, reason, comment }: FeedbackInput, owner: string | null): Promise<FeedbackOutcome> => {
  const config = searchAnalyticsConfig();
  const event = await findSearchEvent(searchId);
  if (!event) return { ok: false, why: 'not_found' };
  if (event.signedIn && event.owner !== owner) return { ok: false, why: 'not_found' };
  if (Date.now() - new Date(event.at).getTime() > config.feedbackWindowHours * 3_600_000) return { ok: false, why: 'expired' };

  const result = await SearchFeedback.updateOne(
    { searchId },
    {
      $set: { rating, reason: reason ?? null, comment: cleanComment(comment), owner },
      $setOnInsert: {
        searchId,
        query: event.query,
        searchMode: event.searchMode,
        fallbackUsed: event.fallbackUsed,
        resultCount: event.resultCount,
        searchedAt: event.at,
        expiresAt: event.expiresAt,
      },
    },
    { upsert: true, runValidators: true },
  ).catch(async (err: Error & { code?: number }) => {
    // Two submissions at the same moment: the second one is an update.
    if (err.code !== 11000) throw err;
    return SearchFeedback.updateOne({ searchId }, { $set: { rating, reason: reason ?? null, comment: cleanComment(comment), owner } });
  });
  await setSearchEventFeedback(searchId, rating);
  return { ok: true, updated: !result.upsertedCount };
};
