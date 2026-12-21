import type { DiscoveryOverviewResponse, FailedSearchResponse, ProductViewResponse, WishlistAnalyticsResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { discoveryOverviewOf, failedSearchesOf, productViewsOf, wishlistsOf } from '../services/discoveryAnalytics.ts';
import { analyticsWindow, objectId, periodOf, type Window } from '../services/sellerAnalytics.ts';
import type { Reply } from '../utils/apiResponse.ts';
import {
  analyticsRequest,
  discoveryExportRequest,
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
// a sellerId). Admin routes run after authorize('admin') and are the only way to see platform-wide search figures.

const me = (req: Request) => objectId((req as Request & { user: { id: string } }).user.id);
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

// GET /api/seller/analytics/product-discovery-overview?range=&from=&to=
export const getDiscoveryOverview = async (req: Request, res: Reply<DiscoveryOverviewResponse>) => {
  const { range, from, to } = validated(req, analyticsRequest).query;
  res.json({ success: true, analytics: await discoveryOverviewOf(me(req), analyticsWindow(range, { from, to })) });
};

// GET /api/seller/analytics/failed-searches?range=&sort=frequent|recent|growth&category=&q=&device=&page=&limit=
// Only searches related to the shop's categories or brands.
export const getFailedSearches = async (req: Request, res: Reply<FailedSearchResponse>) => {
  const { range, from, to, ...f } = validated(req, failedSearchesRequest).query;
  res.json({ success: true, analytics: await failedSearchesOf({ seller: me(req) }, analyticsWindow(range, { from, to }), f) });
};

// GET /api/seller/analytics/product-views?range=&sort=views|unique|growth|conversion|wishlist&product=&category=&device=&source=&page=&limit=
export const getProductViews = async (req: Request, res: Reply<ProductViewResponse>) => {
  const { range, from, to, ...f } = validated(req, productViewsRequest).query;
  res.json({ success: true, analytics: await productViewsOf(me(req), analyticsWindow(range, { from, to }), f) });
};

// GET /api/seller/analytics/wishlists?range=&sort=active|growth|additions|sales|stock&product=&category=&page=&limit=
export const getWishlistAnalytics = async (req: Request, res: Reply<WishlistAnalyticsResponse>) => {
  const { range, from, to, ...f } = validated(req, wishlistAnalyticsRequest).query;
  res.json({ success: true, analytics: await wishlistsOf(me(req), analyticsWindow(range, { from, to }), f) });
};

/** Every row of a section, with the page's filters. */
const ALL = { page: 1, limit: 100_000 };

// GET /api/seller/analytics/product-discovery-export?section=failed-searches|product-views|wishlists&... (CSV)
export const exportDiscovery = async (req: Request, res: Response) => {
  const { range, from, to, section, sort, product, category, device, source, q } = validated(req, discoveryExportRequest).query;
  const w = analyticsWindow(range, { from, to });
  const seller = me(req);
  let csv: string;
  if (section === 'failed-searches') csv = failedSearchesCsv(await failedSearchesOf({ seller }, w, { sort: pick(sort, FAILED_SEARCH_SORTS, 'frequent'), category, q, device, ...ALL }));
  else if (section === 'product-views') csv = productViewsCsv(await productViewsOf(seller, w, { sort: pick(sort, PRODUCT_VIEW_SORTS, 'views'), product, category, device, source, ...ALL }));
  else csv = wishlistsCsv(await wishlistsOf(seller, w, { sort: pick(sort, WISHLIST_SORTS, 'active'), product, category, ...ALL }));
  sendCsv(res, section, w, csv);
};

// ---------- Admins: platform-wide failed searches ----------

// GET /api/admin/analytics/failed-searches?range=&sort=&category=&q=&device=&page=&limit=
export const getPlatformFailedSearches = async (req: Request, res: Reply<FailedSearchResponse>) => {
  const { range, from, to, ...f } = validated(req, failedSearchesRequest).query;
  res.json({ success: true, analytics: await failedSearchesOf('platform', analyticsWindow(range, { from, to }), f) });
};

// GET /api/admin/analytics/failed-searches/export?range=&sort=&category=&q=&device= (CSV)
export const exportPlatformFailedSearches = async (req: Request, res: Response) => {
  const { range, from, to, page: _page, limit: _limit, ...f } = validated(req, failedSearchesRequest).query;
  const w = analyticsWindow(range, { from, to });
  sendCsv(res, 'platform-failed-searches', w, failedSearchesCsv(await failedSearchesOf('platform', w, { ...f, ...ALL })));
};
