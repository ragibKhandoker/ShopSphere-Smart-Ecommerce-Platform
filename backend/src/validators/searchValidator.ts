import type { MergeSearchesRequest, ProductDeal, SearchedRequest, SearchResultEventRequest, StockStatus } from '@shopsphere/shared';
import * as z from 'zod';
import { MAX_RECENT_SEARCHES } from '../models/RecentSearch.ts';
import { idInUrl, paging } from './commonValidator.ts';

// Search history and popular searches (/api/v1/search). A keyword is always a text, never an object, so it
// can't be a database operator.

const MIN = 2;
const MAX = 80;
const MESSAGE = `keyword must be at least ${MIN} characters`;

/** Cleaned the way ?search= is: what is saved is what was searched for. */
const clean = (value: string) => value.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, MAX).trim();

// POST /api/v1/search/recent and POST /api/v1/search/events
export const searchedRequest = {
  body: z.strictObject({ keyword: z.string('keyword is required').overwrite(clean).min(MIN, MESSAGE) }) satisfies z.ZodType<SearchedRequest>,
};

// POST /api/v1/search/recent/merge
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

// DELETE /api/v1/search/recent/:id
export const recentSearchRequest = { params: z.object({ id: idInUrl('Invalid search id', 'VALIDATION_ERROR') }) };

// GET /api/v1/search/popular
export const popularSearchesRequest = { query: z.object({ limit: paging(8, 10).limit }) };

// POST /api/v1/search/results   { keyword, filters }   The filters of the shop's filter panel (docs/PRODUCT_DISCOVERY_ANALYTICS.md).
// Only plain texts and numbers: a filter can't be a database operator, and the API counts the results itself.
const STOCKS = ['in_stock', 'low_stock', 'out_of_stock'] as const satisfies readonly StockStatus[];
const DEALS = ['sale', 'flash', 'featured', 'best', 'new'] as const satisfies readonly ProductDeal[];
const texts = (name: string, max: number, length: number) =>
  z.array(z.string(`${name} must be a list of texts`).trim().min(1, `${name} must not have empty entries`).max(length, `${name} has too long an entry`), `${name} must be a list`).max(max, `${name} can have at most ${max} entries`).optional();
const price = (name: string) => z.number(`${name} must be a number`).min(0, `${name} must be 0 or more`).max(100_000_000, `${name} is too high`).optional();

export const searchResultRequest = {
  body: z.strictObject({
    keyword: z.string('keyword is required').overwrite(clean).min(MIN, MESSAGE),
    filters: z
      .strictObject(
        {
          category: texts('category', 30, 120),
          brand: texts('brand', 30, 40),
          minPrice: price('minPrice'),
          maxPrice: price('maxPrice'),
          rating: z.number('rating must be a number').min(0, 'rating must be from 0 to 5').max(5, 'rating must be from 0 to 5').optional(),
          stock: z.array(z.enum(STOCKS, `stock must be one of: ${STOCKS.join(', ')}`)).max(3).optional(),
          deal: z.array(z.enum(DEALS, `deal must be one of: ${DEALS.join(', ')}`)).max(5).optional(),
        },
        'filters must be an object',
      )
      .refine((f) => f.minPrice === undefined || f.maxPrice === undefined || f.minPrice <= f.maxPrice, { error: 'minPrice can’t be higher than maxPrice', path: ['minPrice'] })
      .optional(),
  }) satisfies z.ZodType<SearchResultEventRequest>,
};
