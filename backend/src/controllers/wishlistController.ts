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
import type { Request } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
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
import { recordWishlistActivity } from '../services/wishlistActivity.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import {
  addToWishlistRequest,
  listWishlistRequest,
  mergeWishlistRequest,
  savedProductRequest,
} from '../validators/wishlistValidator.ts';

// The signed-in user's own wishlist. Every route runs after authMiddleware, and the account always
// comes from the access token: a user id sent by the client is never read.

const account = (req: Request) => (req as Request & { user: { id: string; role: string } }).user;
const userId = (req: Request) => account(req).id;

const limitText = `Your wishlist is full (${MAX_WISHLIST_ITEMS} products). Remove some to save new ones.`;

// GET /api/v1/wishlist?sortBy=addedAt|name|price|discount|rating&sortOrder=asc|desc&page&limit
export const getWishlist = async (req: Request, res: Reply<WishlistResponse>) => {
  const { sortBy, sortOrder, page, limit } = validated(req, listWishlistRequest).query;
  const result = await wishlistPage(userId(req), {
    sortBy,
    direction: sortOrder ? (sortOrder === 'asc' ? 1 : -1) : WISHLIST_SORTS[sortBy],
    page,
    limit,
  });
  res.json({ success: true, ...result });
};

// GET /api/v1/wishlist/ids   Every saved id in one call: which hearts are filled, and the count.
export const getWishlistIds = async (req: Request, res: Reply<WishlistIdsResponse>) => {
  const productIds = await savedProductIds(userId(req));
  res.json({ success: true, productIds, count: productIds.length });
};

// GET /api/v1/wishlist/count
export const getWishlistCount = async (req: Request, res: Reply<WishlistCountResponse>) => {
  res.json({ success: true, count: (await savedProductIds(userId(req))).length });
};

// GET /api/v1/wishlist/check/:productId
export const checkWishlist = async (req: Request, res: Reply<WishlistCheckResponse>) => {
  const { productId } = validated(req, savedProductRequest).params;
  res.json({ success: true, productId, saved: await isSaved(userId(req), productId) });
};

// POST /api/v1/wishlist/add   { productId }   201 when added, 200 when it was saved already
export const addToWishlist = async (req: Request, res: Reply<AddToWishlistResponse>) => {
  const { productId } = validated(req, addToWishlistRequest).body;
  const { added, addedIds, skipped, full } = await addProducts(userId(req), [productId]);
  // Seller analytics (docs/PRODUCT_DISCOVERY_ANALYTICS.md): only a change that really happened.
  await recordWishlistActivity(account(req), 'add', addedIds);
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

// POST /api/v1/wishlist/merge   { productIds }   Products saved on a device before signing in.
// Ids that are invalid, already saved or no longer on sale are skipped.
export const mergeWishlist = async (req: Request, res: Reply<MergeWishlistResponse>) => {
  const { added, addedIds } = await addProducts(userId(req), validated(req, mergeWishlistRequest).body.productIds);
  await recordWishlistActivity(account(req), 'add', addedIds);
  const productIds = await savedProductIds(userId(req));
  res.json({ success: true, added, productIds, count: productIds.length });
};

// DELETE /api/v1/wishlist/remove/:productId   Also fine when it isn't there (e.g. removed on another device).
export const removeFromWishlist = async (req: Request, res: Reply<RemoveFromWishlistResponse>) => {
  const { productId } = validated(req, savedProductRequest).params;
  const removed = await removeProduct(userId(req), productId);
  if (removed) await recordWishlistActivity(account(req), 'remove', [productId]);
  res.json({
    success: true,
    message: removed ? 'Removed from your wishlist' : 'It wasn’t in your wishlist',
    productId,
    removed,
    count: (await savedProductIds(userId(req))).length,
  });
};

// DELETE /api/v1/wishlist/clear
export const emptyWishlist = async (req: Request, res: Reply<ClearWishlistResponse>) => {
  await recordWishlistActivity(account(req), 'remove', await clearWishlist(userId(req)));
  res.json({ success: true, message: 'Your wishlist is empty now', count: 0 });
};
