import type {
  AddToWishlistResponse,
  ClearWishlistResponse,
  MergeWishlistResponse,
  RemoveFromWishlistResponse,
  WishlistCheckResponse,
  WishlistCountResponse,
  WishlistIdsResponse,
  WishlistResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { MAX_WISHLIST_ITEMS } from '../models/Wishlist.ts';
import {
  WISHLIST_SORTS,
  addProducts,
  clearWishlist,
  isSaved,
  removeProduct,
  savedProductIds,
  wishlistPage,
} from '../services/wishlist.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';

// The signed-in user's own wishlist. Every route runs after authMiddleware, and the account always
// comes from the access token: a user id sent by the client is never read.

const ID_RE = /^[0-9a-f]{24}$/i;
const userId = (req: Request) => (req as Request & { user: { id: string } }).user.id;

const invalidId = (res: Response) => fail(res, 400, 'INVALID_PRODUCT_ID', 'Invalid product id');
const limitText = `Your wishlist is full (${MAX_WISHLIST_ITEMS} products). Remove some to save new ones.`;

const whole = (v: unknown, fallback: number, max: number) => Math.min(Math.max(Math.floor(Number(v)) || fallback, 1), max);

// GET /api/wishlist?sortBy=addedAt|name|price|discount|rating&sortOrder=asc|desc&page&limit
export const getWishlist = async (req: Request, res: Reply<WishlistResponse>) => {
  const { sortBy = 'addedAt', sortOrder } = req.query;
  if (typeof sortBy !== 'string' || !Object.hasOwn(WISHLIST_SORTS, sortBy)) {
    return fail(res, 400, 'INVALID_QUERY', `sortBy must be one of: ${Object.keys(WISHLIST_SORTS).join(', ')}`);
  }
  if (sortOrder !== undefined && sortOrder !== 'asc' && sortOrder !== 'desc') {
    return fail(res, 400, 'INVALID_QUERY', 'sortOrder must be asc or desc');
  }
  const result = await wishlistPage(userId(req), {
    sortBy,
    direction: sortOrder ? (sortOrder === 'asc' ? 1 : -1) : WISHLIST_SORTS[sortBy],
    page: whole(req.query.page, 1, 10_000),
    limit: whole(req.query.limit, 12, 100),
  });
  res.json({ success: true, ...result });
};

// GET /api/wishlist/ids   Every saved id in one call: which hearts are filled, and the count.
export const getWishlistIds = async (req: Request, res: Reply<WishlistIdsResponse>) => {
  const productIds = await savedProductIds(userId(req));
  res.json({ success: true, productIds, count: productIds.length });
};

// GET /api/wishlist/count
export const getWishlistCount = async (req: Request, res: Reply<WishlistCountResponse>) => {
  res.json({ success: true, count: (await savedProductIds(userId(req))).length });
};

// GET /api/wishlist/check/:productId
export const checkWishlist = async (req: Request, res: Reply<WishlistCheckResponse>) => {
  const productId = String(req.params.productId);
  if (!ID_RE.test(productId)) return invalidId(res);
  res.json({ success: true, productId, saved: await isSaved(userId(req), productId) });
};

// POST /api/wishlist/add   { productId }   201 when added, 200 when it was saved already
export const addToWishlist = async (req: Request, res: Reply<AddToWishlistResponse>) => {
  const productId = (req.body as { productId?: unknown } | undefined)?.productId;
  if (typeof productId !== 'string' || !ID_RE.test(productId)) return invalidId(res);

  const { added, skipped, full } = await addProducts(userId(req), [productId.toLowerCase()]);
  if (skipped) return fail(res, 404, 'PRODUCT_NOT_FOUND', 'This product is no longer available');
  if (full) return fail(res, 409, 'WISHLIST_FULL', limitText);
  res.status(added ? 201 : 200).json({
    success: true,
    message: added ? 'Saved to your wishlist' : 'Already in your wishlist',
    productId,
    added: added > 0,
    count: (await savedProductIds(userId(req))).length,
  });
};

// POST /api/wishlist/merge   { productIds }   Products saved on a device before signing in.
// Ids that are invalid, already saved or no longer on sale are skipped.
export const mergeWishlist = async (req: Request, res: Reply<MergeWishlistResponse>) => {
  const list = (req.body as { productIds?: unknown } | undefined)?.productIds;
  if (!Array.isArray(list)) return fail(res, 400, 'VALIDATION_ERROR', 'productIds must be a list of product ids');
  const ids = list
    .filter((id): id is string => typeof id === 'string' && ID_RE.test(id))
    .map((id) => id.toLowerCase())
    .slice(0, MAX_WISHLIST_ITEMS);
  const { added } = await addProducts(userId(req), ids);
  const productIds = await savedProductIds(userId(req));
  res.json({ success: true, added, productIds, count: productIds.length });
};

// DELETE /api/wishlist/remove/:productId   Also fine when it isn't there (e.g. removed on another device).
export const removeFromWishlist = async (req: Request, res: Reply<RemoveFromWishlistResponse>) => {
  const productId = String(req.params.productId);
  if (!ID_RE.test(productId)) return invalidId(res);
  const removed = await removeProduct(userId(req), productId);
  res.json({
    success: true,
    message: removed ? 'Removed from your wishlist' : 'It wasn’t in your wishlist',
    productId,
    removed,
    count: (await savedProductIds(userId(req))).length,
  });
};

// DELETE /api/wishlist/clear
export const emptyWishlist = async (req: Request, res: Reply<ClearWishlistResponse>) => {
  await clearWishlist(userId(req));
  res.json({ success: true, message: 'Your wishlist is empty now', count: 0 });
};
