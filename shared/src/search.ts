// /api/v1/search: what people searched for. The products a search finds are in product.ts.
import type { ApiOk, IsoDate } from './common.ts';

export interface RecentSearch {
  id: string;
  /** As it was typed, with single spaces. */
  keyword: string;
  searchedAt: IsoDate;
}

/** GET /search/recent, and the reply of every change: the whole list, newest first. */
export type RecentSearchesResponse = ApiOk<{ searches: RecentSearch[] }>;

/** POST /search/recent (signed in: saved and counted) and POST /search/events (guests: only counted). */
export interface SearchedRequest {
  keyword: string;
}

/** POST /search/recent/merge: searches made on a device before signing in, newest first. */
export interface MergeSearchesRequest {
  keywords: string[];
}

export interface PopularSearch {
  keyword: string;
}

/** GET /search/popular. Most popular first. */
export type PopularSearchesResponse = ApiOk<{ searches: PopularSearch[] }>;
