import type { ApiOk, CampaignOverviewResponse, CampaignProductsResponse, CampaignResponse, CartPricesResponse } from '@shopsphere/shared';
import { timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import type { AuthUser } from '../middleware/authMiddleware.ts';
import { validated } from '../middleware/validateMiddleware.ts';
import Product, { LIVE } from '../models/Product.js';
import { currentPrices } from '../services/campaignPricing.ts';
import { priceDropOf, runsLow } from '../services/customerAlerts.ts';
import { statusOf } from '../services/wishlist.ts';
import { campaignOverview, publicCampaign, publicCampaignProducts } from '../services/campaigns.ts';
import { runCampaignSchedule } from '../services/campaignScheduler.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { cartPricesRequest, publicCampaignProductsRequest, publicCampaignRequest } from '../validators/campaignValidator.ts';

// Flash sales and campaigns for customers (docs/CAMPAIGNS.md): the active and upcoming campaigns, one
// campaign's page and products, and what the cart costs now. Drafts, paused and cancelled campaigns are
// never shown, nor who made them. Every reply carries the server's clock for the countdowns.

const serverTime = () => new Date().toISOString();
const notFound = (res: Response) => fail(res, 404, 'CAMPAIGN_NOT_FOUND', 'This campaign has ended or doesn’t exist');
/** Shared by everyone: a browser may keep it for a few seconds. */
// Shared caches (a CDN) may keep it 10 seconds; browsers ask again, so a countdown reaching zero sees the new state.
const shortCache = (res: Response) => res.set('Cache-Control', 'public, max-age=0, s-maxage=10');

// GET /api/v1/campaigns   Active and upcoming together.
export const getOverview = async (_req: Request, res: Reply<CampaignOverviewResponse>) => {
  shortCache(res);
  res.json({ success: true, ...(await campaignOverview()), serverTime: serverTime() });
};

// GET /api/v1/campaigns/active
export const getActive = async (_req: Request, res: Reply<CampaignOverviewResponse>) => {
  const { active } = await campaignOverview();
  shortCache(res);
  res.json({ success: true, campaigns: active, serverTime: serverTime() } as never);
};

// GET /api/v1/campaigns/upcoming
export const getUpcoming = async (_req: Request, res: Reply<CampaignOverviewResponse>) => {
  const { upcoming } = await campaignOverview();
  shortCache(res);
  res.json({ success: true, campaigns: upcoming, serverTime: serverTime() } as never);
};

// GET /api/v1/campaigns/:slug
export const getPublicCampaign = async (req: Request, res: Reply<CampaignResponse>) => {
  const { slug } = validated(req, publicCampaignRequest).params;
  const found = await publicCampaign(slug);
  if (!found) return notFound(res);
  shortCache(res);
  res.json({ success: true, campaign: found.view, serverTime: serverTime() });
};

// GET /api/v1/campaigns/:slug/products?category=&search=&sort=&page=&limit=
export const getPublicCampaignProducts = async (req: Request, res: Reply<CampaignProductsResponse>) => {
  const { params, query } = validated(req, publicCampaignProductsRequest);
  const found = await publicCampaign(params.slug);
  if (!found) return notFound(res);
  const result = await publicCampaignProducts(found.doc, query);
  shortCache(res);
  res.json({ success: true, ...result, serverTime: serverTime() });
};

// POST /api/v1/cart/prices   { items }   What every line of the cart costs now, from the database. The cart and
// the checkout page show these; placing the order works them out once more.
export const postCartPrices = async (req: Request, res: Reply<CartPricesResponse>) => {
  const { items } = validated(req, cartPricesRequest).body;
  const user = (req as Request & { user?: AuthUser }).user;
  const products = await Product.find({ _id: { $in: items.map((i) => i.productId) }, ...LIVE }).select('price stock lowStockThreshold availability +customerAlert').lean();
  const prices = await currentPrices(products as never, user?.role === 'customer' ? user.id : undefined);
  res.set('Cache-Control', 'no-store');
  res.json({
    success: true,
    prices: products.map((p) => {
      const now = prices.get(String(p._id))!;
      return {
        productId: String(p._id),
        price: now.price,
        regularPrice: now.regularPrice,
        campaign: now.campaign,
        campaignAllowance: now.allowance,
        stock: Number(p.stock ?? 0),
        lowStock: runsLow(p as never),
        status: statusOf(p as never) as Exclude<ReturnType<typeof statusOf>, 'unavailable'>,
        priceDrop: priceDropOf(p, now.price),
      };
    }),
    serverTime: serverTime(),
  });
};

const sameSecret = (given: string, expected: string) => {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
};

// POST /api/v1/campaigns/schedule/run   Authorization: Bearer <CAMPAIGN_CRON_SECRET>
// For hosts that sleep or run without a long-lived server: an outside cron moves campaigns on. Without
// CAMPAIGN_CRON_SECRET this endpoint doesn't exist.
export const runSchedule = async (req: Request, res: Reply<ApiOk<{ started: number; completed: number }>>) => {
  const secret = process.env.CAMPAIGN_CRON_SECRET?.trim();
  if (!secret || secret.length < 24) return fail(res, 404, 'NOT_FOUND', 'Not found');
  const [scheme, token] = (req.headers.authorization || '').split(' ');
  if (scheme !== 'Bearer' || !token || !sameSecret(token, secret)) return fail(res, 401, 'TOKEN_INVALID', 'Not allowed');
  res.json({ success: true, ...(await runCampaignSchedule()) });
};
