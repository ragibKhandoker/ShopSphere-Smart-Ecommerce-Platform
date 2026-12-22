import type { DiscoveryOverviewResponse, FailedSearchResponse, ProductViewResponse, WishlistAnalyticsResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { discoveryOverviewOf, discoveryWindow, failedSearchesOf, productViewsOf, wishlistsOf, type Scope } from '../services/discoveryAnalytics.ts';
import { objectId, periodOf, type Window } from '../services/sellerAnalytics.ts';
import type { Reply } from '../utils/apiResponse.ts';
import {
  discoveryExportRequest,
  discoveryOverviewRequest,
  FAILED_SEARCH_SORTS,
  failedSearchesRequest,
  PRODUCT_VIEW_SORTS,
  productViewsRequest,
  wishlistAnalyticsRequest,
  WISHLIST_SORTS,
} from '../validators/sellerAnalyticsValidator.ts';
import { failedSearchesCsv, productViewsCsv, wishlistsCsv } from '../views/analytics/discoveryExports.ts';

// Product Discovery Analytics (docs/PRODUCT_DISCOVERY_ANALYTICS.md). Seller routes run after authMiddleware +
// authorize('seller'): the shop is always the signed-in account, never an id the page sends (the strict validators refuse
// a sellerId). Admin routes run after authorize('admin') and are the only way to see platform-wide figures. Each
// handler is written once, for a scope: the seller's own shop or the platform.

const me = (req: Request): Scope => ({ seller: objectId((req as Request & { user: { id: string } }).user.id) });
const platform = (): Scope => 'platform';
const pick = <T extends string>(value: string | undefined, options: readonly T[], fallback: T) => (options.includes(value as T) ? (value as T) : fallback);

const sendCsv = (res: Response, name: string, w: Window, csv: string) => {
  const p = periodOf(w);
  const data = Buffer.from(csv, 'utf8');
  res.set({
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Length': String(data.length),
    'Content-Disposition': `attachment; filename="shopsphere-${name}-${p.firstDay}-to-${p.lastDay}.csv"`,
    'Cache-Control': 'no-store, private',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(data);
};

const overview = (scopeOf: (req: Request) => Scope) => async (req: Request, res: Reply<DiscoveryOverviewResponse>) => {
  const { range, from, to } = validated(req, discoveryOverviewRequest).query;
  res.json({ success: true, analytics: await discoveryOverviewOf(scopeOf(req), await discoveryWindow(range, { from, to })) });
};

const failedSearches = (scopeOf: (req: Request) => Scope) => async (req: Request, res: Reply<FailedSearchResponse>) => {
  const { range, from, to, ...f } = validated(req, failedSearchesRequest).query;
  res.json({ success: true, analytics: await failedSearchesOf(scopeOf(req), await discoveryWindow(range, { from, to }), f) });
};

const productViews = (scopeOf: (req: Request) => Scope) => async (req: Request, res: Reply<ProductViewResponse>) => {
  const { range, from, to, ...f } = validated(req, productViewsRequest).query;
  res.json({ success: true, analytics: await productViewsOf(scopeOf(req), await discoveryWindow(range, { from, to }), f) });
};

const wishlists = (scopeOf: (req: Request) => Scope) => async (req: Request, res: Reply<WishlistAnalyticsResponse>) => {
  const { range, from, to, ...f } = validated(req, wishlistAnalyticsRequest).query;
  res.json({ success: true, analytics: await wishlistsOf(scopeOf(req), await discoveryWindow(range, { from, to }), f) });
};

/** Every row of a section, with the page's filters. */
const ALL = { page: 1, limit: 100_000 };

const exportSection = (scopeOf: (req: Request) => Scope, prefix: string) => async (req: Request, res: Response) => {
  const { range, from, to, section, sort, product, category, device, source, q } = validated(req, discoveryExportRequest).query;
  const w = await discoveryWindow(range, { from, to });
  const scope = scopeOf(req);
  let csv: string;
  if (section === 'failed-searches') csv = failedSearchesCsv(await failedSearchesOf(scope, w, { sort: pick(sort, FAILED_SEARCH_SORTS, 'frequent'), category, q, device, ...ALL }));
  else if (section === 'product-views') csv = productViewsCsv(await productViewsOf(scope, w, { sort: pick(sort, PRODUCT_VIEW_SORTS, 'views'), product, category, device, source, ...ALL }));
  else csv = wishlistsCsv(await wishlistsOf(scope, w, { sort: pick(sort, WISHLIST_SORTS, 'active'), product, category, ...ALL }));
  sendCsv(res, `${prefix}${section}`, w, csv);
};

// ---------- Sellers: their own shop ----------

// GET /api/v1/seller/analytics/product-discovery-overview?range=&from=&to=
export const getDiscoveryOverview = overview(me);
// GET /api/v1/seller/analytics/failed-searches?range=&sort=frequent|recent|growth&category=&q=&device=&page=&limit=
// Only searches related to the shop's categories or brands.
export const getFailedSearches = failedSearches(me);
// GET /api/v1/seller/analytics/product-views?range=&sort=views|least|unique|growth|conversion|wishlist&product=&category=&device=&source=&page=&limit=
export const getProductViews = productViews(me);
// GET /api/v1/seller/analytics/wishlists?range=&sort=active|least|growth|additions|sales|stock&product=&category=&page=&limit=
export const getWishlistAnalytics = wishlists(me);
// GET /api/v1/seller/analytics/product-discovery-export?section=failed-searches|product-views|wishlists&... (CSV)
export const exportDiscovery = exportSection(me, '');

// ---------- Admins: the whole platform ----------

// GET /api/v1/admin/analytics/product-overview?range=&from=&to=
export const getPlatformProductOverview = overview(platform);
// GET /api/v1/admin/analytics/failed-searches?range=&sort=&category=&q=&device=&page=&limit=
export const getPlatformFailedSearches = failedSearches(platform);
// GET /api/v1/admin/analytics/most-viewed?range=&sort=&product=&category=&device=&source=&page=&limit=
export const getPlatformProductViews = productViews(platform);
// GET /api/v1/admin/analytics/most-wishlisted?range=&sort=&product=&category=&page=&limit=
export const getPlatformWishlists = wishlists(platform);
// GET /api/v1/admin/analytics/product-export?section=failed-searches|product-views|wishlists&... (CSV)
export const exportPlatformProducts = exportSection(platform, 'platform-');

// GET /api/v1/admin/analytics/failed-searches/export?range=&sort=&category=&q=&device= (CSV), kept for existing links.
export const exportPlatformFailedSearches = async (req: Request, res: Response) => {
  const { range, from, to, page: _page, limit: _limit, ...f } = validated(req, failedSearchesRequest).query;
  const w = await discoveryWindow(range, { from, to });
  sendCsv(res, 'platform-failed-searches', w, failedSearchesCsv(await failedSearchesOf('platform', w, { ...f, ...ALL })));
};
