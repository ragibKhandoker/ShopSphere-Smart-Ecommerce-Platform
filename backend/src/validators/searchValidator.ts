import type { MergeSearchesRequest, SearchedRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { MAX_RECENT_SEARCHES } from '../models/RecentSearch.ts';
import { idInUrl, paging } from './commonValidator.ts';

// Search history and popular searches (/api/search). A keyword is always a text, never an object, so it
// can't be a database operator.

const MIN = 2;
const MAX = 80;
const MESSAGE = `keyword must be at least ${MIN} characters`;

/** Cleaned the way ?search= is: what is saved is what was searched for. */
const clean = (value: string) => value.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, MAX).trim();

// POST /api/search/recent and POST /api/search/events
export const searchedRequest = {
  body: z.strictObject({ keyword: z.string('keyword is required').overwrite(clean).min(MIN, MESSAGE) }) satisfies z.ZodType<SearchedRequest>,
};

// POST /api/search/recent/merge
// The list was kept in a browser: an entry that can't be a search is skipped instead of refusing the others.
export const mergeSearchesRequest = {
  body: z.strictObject({
    keywords: z.array(z.unknown(), 'keywords must be a list of searches').transform((list) =>
      list
        .slice(0, 100)
        .filter((k) => typeof k === 'string')
        .map(clean)
        .filter((k) => k.length >= MIN)
        .slice(0, MAX_RECENT_SEARCHES),
    ),
  }) satisfies z.ZodType<MergeSearchesRequest>,
};

// DELETE /api/search/recent/:id
export const recentSearchRequest = { params: z.object({ id: idInUrl('Invalid search id', 'VALIDATION_ERROR') }) };

// GET /api/search/popular
export const popularSearchesRequest = { query: z.object({ limit: paging(8, 10).limit }) };
