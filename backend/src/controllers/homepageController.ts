import type { ApiOk, HomepageShelvesResponse, ShelfKey, ShelfPageResponse, ShelfSlug } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import { recordProductEvent } from '../services/productEngagement.ts';
import { allShelves, shelfPage } from '../services/homepageShelves.ts';
import type { Reply } from '../utils/apiResponse.ts';
import { deviceTypeOf, looksLikeBot } from '../utils/userAgent.ts';
import { accountVisitor, analyticsAllowed, guestVisitor } from '../utils/visitor.ts';
import { productEventRequest, shelfPageRequest, shelvesRequest } from '../validators/homepageValidator.ts';

// The homepage's product shelves (docs/HOMEPAGE_SHELVES.md). Who is signed in comes from the verified
// access token (optionalAuth), never from the request's own fields.

const KEY_OF: Record<ShelfSlug, ShelfKey> = {
  'flash-deals': 'flashDeals',
  'new-arrivals': 'newArrivals',
  trending: 'trending',
  'best-sellers': 'bestSellers',
  'under-500': 'under500',
  'for-you': 'forYou',
};

const signedIn = (req: Request) => (req as Request & { user?: AuthUser }).user ?? null;

/** For You is one account's own: never kept by a browser cache or a proxy for anyone else. */
const personal = (res: Response) => res.set('Cache-Control', 'private, no-store');

// GET /api/v1/homepage/shelves?limit=   Every shelf's first products, in one request.
export const getShelves = async (req: Request, res: Reply<HomepageShelvesResponse>) => {
  const { limit } = validated(req, shelvesRequest).query;
  const shelves = await allShelves(limit, signedIn(req)?.id ?? null);
  personal(res);
  res.json({ success: true, shelves, serverTime: new Date().toISOString() });
};

// GET /api/v1/homepage/:shelf?page=&limit=   One shelf, page by page (View All).
export const getShelfPage = async (req: Request, res: Reply<ShelfPageResponse>) => {
  const { params, query } = validated(req, shelfPageRequest);
  const key = KEY_OF[params.shelf];
  const result = await shelfPage(key, query, signedIn(req)?.id ?? null);
  if (key === 'forYou') personal(res);
  else res.set('Cache-Control', 'public, max-age=30');
  res.json({
    success: true,
    key,
    ...result,
    page: query.page,
    pages: Math.ceil(result.total / query.limit),
    serverTime: new Date().toISOString(),
  } as ShelfPageResponse);
};

// POST /api/v1/homepage/events   A product page was opened, or a product put in the cart. Counted only with
// analytics consent (docs/COOKIE_CONSENT.md), never from bots; the answer is the same either way. The page can't add more
// than one view per visit: repeats are counted once (services/productEngagement.ts).
export const recordEvent = async (req: Request, res: Reply<ApiOk>) => {
  const { productId, type, source } = validated(req, productEventRequest).body;
  const agent = req.get('user-agent');
  if (analyticsAllowed(req) && !looksLikeBot(agent)) {
    const user = signedIn(req);
    // Admins and sellers looking at products aren't shoppers' interest.
    if (!user || user.role === 'customer') {
      await recordProductEvent(productId, type, user ? accountVisitor('product', user.id) : guestVisitor('product', req, res), user?.id ?? null, {
        source,
        device: deviceTypeOf(agent),
      });
    }
  }
  res.status(202).json({ success: true });
};
