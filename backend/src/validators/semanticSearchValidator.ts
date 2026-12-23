import type { SemanticSearchMode } from '@shopsphere/shared';
import * as z from 'zod';
import { flag, listInUrl, optionalInUrl, paging } from './commonValidator.ts';

// Semantic product search (docs/SEMANTIC_SEARCH.md). A query is always plain text, never an object, so it can't be
// a database operator; control characters are removed and it is cut to MAX_QUERY characters before anything else.

export const MIN_QUERY = 2;
export const MAX_QUERY = 200;
const MAX_PRICE = 100_000_000;
const MODES = ['hybrid', 'semantic', 'keyword'] as const satisfies readonly SemanticSearchMode[];

/** One line of text: no control characters or HTML brackets, single spaces, at most MAX_QUERY characters. */
const clean = (value: string) =>
  value
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, MAX_QUERY)
    .trim();

const queryText = z
  .string('q must be a text')
  .overwrite(clean)
  .min(MIN_QUERY, `Type at least ${MIN_QUERY} characters to search`);

const price = (name: string) => {
  const message = `${name} must be a number from 0 to ${MAX_PRICE}`;
  return optionalInUrl(z.string(message).trim().transform(Number).pipe(z.number(message).min(0, message).max(MAX_PRICE, message)).optional());
};

// GET /api/v1/products/semantic-search?q=comfortable shoes for walking&category=&brand=&minPrice=&maxPrice=&inStock=&mode=&page=&limit=
export const semanticSearchRequest = {
  query: z
    .strictObject({
      q: z.preprocess((v) => v ?? '', queryText),
      mode: optionalInUrl(z.enum(MODES, `mode must be one of: ${MODES.join(', ')}`).default('hybrid')),
      // Slugs, as on /shop (category=phones,laptops).
      category: listInUrl('category must be a category', 30).transform((list) => list.map((slug) => slug.toLowerCase().slice(0, 120))),
      brand: listInUrl('brand must be a brand name', 30).transform((list) => list.map((b) => b.slice(0, 40))),
      minPrice: price('minPrice'),
      maxPrice: price('maxPrice'),
      inStock: optionalInUrl(flag('inStock must be true or false').optional()),
      // false: filters said in the query's words ("under 50k") are not applied; the shop's chip for them was removed.
      hints: optionalInUrl(flag('hints must be true or false').default(true)),
      // Pages go as deep as the ranking (SEMANTIC_MAX_RESULTS): past it they are simply empty.
      ...paging(12, 48),
    })
    .refine(({ minPrice, maxPrice }) => minPrice === undefined || maxPrice === undefined || minPrice <= maxPrice, {
      error: 'minPrice can’t be higher than maxPrice',
      path: ['minPrice'],
    }),
};

export type SemanticSearchParams = z.output<typeof semanticSearchRequest.query>;

// GET /api/v1/products/semantic-search/suggestions?q=   Shorter than a search: it runs while typing.
export const semanticSuggestionsRequest = {
  query: z.strictObject({
    q: z.preprocess((v) => v ?? '', z.string('q must be a text').overwrite((v) => clean(v).slice(0, 80))),
  }),
};
