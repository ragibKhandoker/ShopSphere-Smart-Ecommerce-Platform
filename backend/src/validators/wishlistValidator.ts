import type { AddToWishlistRequest, MergeWishlistRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { MAX_WISHLIST_ITEMS } from '../models/Wishlist.ts';
import { OBJECT_ID_RE, choice, idInUrl, paging, sortOrder } from './commonValidator.ts';

// The signed-in user's wishlist (/api/v1/wishlist). Whose it is always comes from the access token.

export const WISHLIST_SORT_NAMES = ['addedAt', 'name', 'price', 'discount', 'rating'] as const;

// GET /api/v1/wishlist
export const listWishlistRequest = {
  query: z.object({ sortBy: choice('sortBy', WISHLIST_SORT_NAMES, 'addedAt'), sortOrder, ...paging(12, 100) }),
};

const productId = idInUrl('Invalid product id', 'INVALID_PRODUCT_ID');

// GET /api/v1/wishlist/check/:productId and DELETE /api/v1/wishlist/remove/:productId
export const savedProductRequest = { params: z.object({ productId }) };

// POST /api/v1/wishlist/add
export const addToWishlistRequest = {
  body: z.strictObject({
    productId: z.preprocess((v) => (typeof v === 'string' ? v : ''), productId),
  }) satisfies z.ZodType<AddToWishlistRequest>,
};

// POST /api/v1/wishlist/merge
// The list was kept in a browser, maybe for months: entries that can't be an id are skipped, so one
// bad entry doesn't cost the visitor the others.
export const mergeWishlistRequest = {
  body: z.strictObject({
    productIds: z.array(z.unknown(), 'productIds must be a list of product ids').transform((list) =>
      list
        .filter((id): id is string => typeof id === 'string' && OBJECT_ID_RE.test(id))
        .map((id) => id.toLowerCase())
        .slice(0, MAX_WISHLIST_ITEMS),
    ),
  }) satisfies z.ZodType<MergeWishlistRequest>,
};
