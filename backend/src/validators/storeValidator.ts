import type { SaveReviewRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { MAX_REVIEW_LENGTH } from '../models/Review.ts';
import { OBJECT_ID_RE, objectId, optionalInUrl, paging, refuseWith, wholeNumber } from './commonValidator.ts';
import { storeProductQuery } from './productValidator.ts';

// Public stores (/api/v1/stores) and reviews (/api/v1/reviews).

// Letters of any language (a shop with a Bangla name has a Bangla address) and numbers, with single dashes.
const SLUG_RE = /^[\p{L}\p{M}\p{N}]+(-[\p{L}\p{M}\p{N}]+)*$/u;
const MAX_SLUG = 60;

const NOT_FOUND = 'Store not found';

/** A malformed address is a store that doesn't exist. */
const params = z.object({
  slug: z
    .string(NOT_FOUND)
    .toLowerCase()
    .refine((v) => v.length <= MAX_SLUG && SLUG_RE.test(v), { error: NOT_FOUND, ...refuseWith('STORE_NOT_FOUND', 404) }),
});

const SLUG_LENGTH = `Store address must be 3–${MAX_SLUG} characters`;

/** The address a seller chooses for their store. */
export const storeSlug = z
  .string(SLUG_LENGTH)
  .overwrite((v) => v.trim().toLowerCase())
  .min(3, SLUG_LENGTH)
  .max(MAX_SLUG, SLUG_LENGTH)
  .regex(SLUG_RE, 'Use letters and numbers, with single dashes between words');

// GET /api/v1/stores/:slug and /stats; /follow; POST /view
export const storeRequest = { params };

// GET /api/v1/stores/:slug/products
export const storeProductsRequest = { params, query: storeProductQuery };

const STARS = 'rating must be a whole number from 1 to 5';

// GET /api/v1/stores/:slug/reviews
export const storeReviewsRequest = {
  params,
  query: z.object({
    rating: optionalInUrl(z.string(STARS).regex(/^[1-5]$/, STARS).transform(Number).optional()),
    ...paging(10),
  }),
};

// ---------- Reviews ----------

const CHOOSE_PRODUCT = 'Choose a product to review';

// PUT /api/v1/reviews
export const saveReviewRequest = {
  body: z.strictObject({
    productId: objectId(CHOOSE_PRODUCT),
    rating: wholeNumber(1, 5, 'Choose 1 to 5 stars'),
    // Always shown as plain text. Control characters are dropped, apart from line breaks.
    comment: z
      .string('The review must be a text')
      .overwrite((v) =>
        v
          .replace(/\r\n?/g, '\n')
          .replace(/[^\P{Cc}\n]/gu, ' ')
          .replace(/\n{3,}/g, '\n\n')
          .trim(),
      )
      .max(MAX_REVIEW_LENGTH, `The review must be at most ${MAX_REVIEW_LENGTH} characters`)
      .default(''),
  } satisfies Record<keyof SaveReviewRequest, z.ZodType>),
};

// DELETE /api/v1/reviews/:productId
export const deleteReviewRequest = { params: z.object({ productId: objectId(CHOOSE_PRODUCT) }) };

// GET /api/v1/reviews/mine
export const myReviewsRequest = {
  query: z.object({
    productIds: z
      .string('productIds must be a list of product ids with commas')
      .transform((v) => v.split(',').map((id) => id.trim()).filter((id) => OBJECT_ID_RE.test(id)).slice(0, 50)),
  }),
};
