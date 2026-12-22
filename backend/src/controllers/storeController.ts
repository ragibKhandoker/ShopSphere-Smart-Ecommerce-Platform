import type {
  ApiOk,
  ProductListResponse,
  StoreFollowResponse,
  StoreResponse,
  StoreReviewsResponse,
  StoreStatsResponse,
} from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { LISTED } from '../models/Product.js';
import { loadCategoryTree } from '../services/categoryTree.ts';
import { listProductPage, productFacets, productFilter, productOrder, productSearch } from '../services/productListing.ts';
import { storeReviews } from '../services/reviews.ts';
import { findStore, follow, isFollowing, publicStore, unfollow } from '../services/stores.ts';
import { followerCount, recordVisit, storeStats } from '../services/storeStats.ts';
import { verifyAccessToken } from '../utils/accessToken.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { accountVisitor, analyticsAllowed, guestVisitor } from '../utils/visitor.ts';
import { storeProductsRequest, storeRequest, storeReviewsRequest } from '../validators/storeValidator.ts';

// A seller's public store: /store/<slug> on the website. Addresses it had before work too. A shop that
// isn't approved answers like one that doesn't exist.

const storeNotFound = (res: Response) => fail(res, 404, 'STORE_NOT_FOUND', 'Store not found');

const storeOf = (req: Request) => findStore(validated(req, storeRequest).params.slug);

const userId = (req: Request) => (req as Request & { user: { id: string } }).user.id;

// GET /api/v1/stores/:slug
export const getStore = async (req: Request, res: Reply<StoreResponse>) => {
  const store = await storeOf(req);
  if (!store) return storeNotFound(res);
  res.json({ success: true, store: await publicStore(store) });
};

// GET /api/v1/stores/:slug/stats
export const getStoreStats = async (req: Request, res: Reply<StoreStatsResponse>) => {
  const store = await storeOf(req);
  if (!store) return storeNotFound(res);
  res.json({ success: true, stats: await storeStats(store._id) });
};

// GET /api/v1/stores/:slug/products   Takes and answers what GET /api/v1/products does.
export const getStoreProducts = async (req: Request, res: Reply<ProductListResponse>) => {
  const { params, query: q } = validated(req, storeProductsRequest);
  const [store, tree] = await Promise.all([findStore(params.slug), loadCategoryTree()]);
  if (!store) return storeNotFound(res);

  const search = q.search ? productSearch(q.search, tree) : undefined;
  const base = { ...LISTED, ...search?.filter, seller: store._id };
  const [list, facets] = await Promise.all([
    listProductPage(productFilter(base, q, tree), productOrder(q, { isFeatured: -1, sold: -1 }, search?.score), q),
    q.facets ? productFacets(base, q, tree) : undefined,
  ]);
  res.json({ ...list, ...(facets && { facets }) });
};

// GET /api/v1/stores/:slug/reviews?rating=&page=&limit=
export const getStoreReviews = async (req: Request, res: Reply<StoreReviewsResponse>) => {
  const { params, query } = validated(req, storeReviewsRequest);
  const store = await findStore(params.slug);
  if (!store) return storeNotFound(res);
  res.json({ success: true, ...(await storeReviews(store._id, query)) });
};

// ---------- Following (signed in) ----------

// GET /api/v1/stores/:slug/follow
export const getFollow = async (req: Request, res: Reply<StoreFollowResponse>) => {
  const store = await storeOf(req);
  if (!store) return storeNotFound(res);
  const [following, followers] = await Promise.all([isFollowing(userId(req), store._id), followerCount(store._id)]);
  res.json({ success: true, following, followers });
};

// POST /api/v1/stores/:slug/follow   Also fine when they follow it already.
export const followStore = async (req: Request, res: Reply<StoreFollowResponse>) => {
  const store = await storeOf(req);
  if (!store) return storeNotFound(res);
  if (String(store._id) === userId(req)) return fail(res, 403, 'OWN_STORE', 'You can’t follow your own store');
  await follow(userId(req), store);
  res.json({ success: true, following: true, followers: await followerCount(store._id) });
};

// DELETE /api/v1/stores/:slug/follow
export const unfollowStore = async (req: Request, res: Reply<StoreFollowResponse>) => {
  const store = await storeOf(req);
  if (!store) return storeNotFound(res);
  await unfollow(userId(req), store._id);
  res.json({ success: true, following: false, followers: await followerCount(store._id) });
};

// ---------- Visits ----------

/** Who is signed in, if anyone. Good enough for counting only: the account itself isn't looked up. */
const signedInId = (req: Request) => {
  const [scheme, token] = (req.headers.authorization ?? '').split(' ');
  if (scheme !== 'Bearer' || !token) return null;
  try {
    return verifyAccessToken(token).sub;
  } catch {
    return null;
  }
};

// POST /api/v1/stores/:slug/view   Sent once when a store is opened. A seller's visits to their own don't count,
// and nobody's without analytics consent (docs/COOKIE_CONSENT.md).
export const viewStore = async (req: Request, res: Reply<ApiOk>) => {
  const store = await storeOf(req);
  if (!store) return storeNotFound(res);
  const viewer = signedInId(req);
  if (viewer !== String(store._id) && analyticsAllowed(req)) {
    await recordVisit(store._id, viewer ? accountVisitor('store', viewer) : guestVisitor('store', req, res));
  }
  res.status(202).json({ success: true });
};
