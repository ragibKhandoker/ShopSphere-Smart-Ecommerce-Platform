import type { CampaignProductInput, SaveCampaignRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { CAMPAIGN_STATUSES, CAMPAIGN_TYPES, DESCRIPTION_MAX, MAX_CAMPAIGN_PRODUCTS, NAME_MAX } from '../models/Campaign.ts';
import { DISCOUNT_TYPES, MAX_PERCENT } from '../models/CampaignProduct.ts';
import { MAX_PER_CUSTOMER } from '../services/campaigns.ts';
import { cartItems } from './cartValidator.ts';
import {
  ALWAYS,
  choice,
  idInUrl,
  lineOfText,
  numeric,
  objectId,
  optionalInUrl,
  paging,
  requiredLine,
  searchText,
  webLink,
  wholeNumber,
  withoutTags,
} from './commonValidator.ts';

// Flash sales and campaigns (docs/CAMPAIGNS.md). Prices are never accepted from a request: only the kind of
// discount and its value. The server works the campaign price out and checks it against the product.

const BAD_PRODUCT = 'Choose a product from the list';
const MAX_STOCK = 1_000_000;

/** Text with line breaks, without markup. */
const description = z
  .string('The description must be text')
  .overwrite((v) =>
    withoutTags(v)
      .replace(/\r\n?/g, '\n')
      .replace(/[^\P{Cc}\n\t]/gu, ' ')
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\n{3,}/g, '\n\n')
      .trim(),
  )
  .max(DESCRIPTION_MAX, `The description must be at most ${DESCRIPTION_MAX} characters`);

/** A moment, as ISO 8601 with its time zone (what the browser's toISOString gives). */
const moment = (label: string) =>
  z.iso.datetime({ offset: true, message: `Choose the ${label} date and time` }).transform((v) => new Date(v));

/** A whole number, or nothing (null / '' / left out): no separate limit. */
const optionalLimit = (min: number, max: number, message: string) =>
  z.preprocess((v) => (v === '' || v === undefined ? null : v), wholeNumber(min, max, message).nullable()).default(null);

const productLine = z.strictObject({
  productId: objectId(BAD_PRODUCT),
  discountType: z.enum(DISCOUNT_TYPES, 'Choose a discount type'),
  discountValue: numeric('Enter the discount').refine((v) => Number.isFinite(v) && v > 0 && v <= 10_000_000, 'Enter a discount above 0'),
  allocatedStock: optionalLimit(1, MAX_STOCK, 'Campaign stock must be a whole number, 1 or more'),
  maxPerCustomer: optionalLimit(1, MAX_PER_CUSTOMER, `The limit per customer must be a whole number from 1 to ${MAX_PER_CUSTOMER}`),
} satisfies Record<keyof CampaignProductInput, z.ZodType>);

const campaignBody = z
  .strictObject({
    name: requiredLine('Campaign name', { min: 3, max: NAME_MAX }),
    description: description.default(''),
    bannerImage: z.literal('').or(webLink('Enter an image link starting with https://')).optional(),
    type: z.enum(CAMPAIGN_TYPES, 'Choose a campaign type'),
    startAt: moment('start'),
    endAt: moment('end'),
    status: z.enum(['draft', 'scheduled'], 'Choose draft or scheduled'),
    products: z.array(productLine, 'Choose the products').max(MAX_CAMPAIGN_PRODUCTS, `A campaign can have up to ${MAX_CAMPAIGN_PRODUCTS} products`),
  } satisfies Record<keyof SaveCampaignRequest, z.ZodType>)
  .superRefine((value, ctx) => {
    const { startAt, endAt, status, products } = value;
    const problem = (path: (string | number)[], message: string) => ctx.addIssue({ code: 'custom', path, message });
    if (startAt instanceof Date && endAt instanceof Date && endAt <= startAt) problem(['endAt'], 'The end must be after the start');
    if (status === 'scheduled' && Array.isArray(products) && products.length === 0) problem(['products'], 'Add at least one product before scheduling');
    for (const [i, p] of (Array.isArray(products) ? products : []).entries()) {
      if (p?.discountType === 'percentage' && typeof p.discountValue === 'number' && p.discountValue > MAX_PERCENT) {
        problem(['products', i, 'discountValue'], `The discount can be at most ${MAX_PERCENT}%`);
      }
    }
  }, ALWAYS);

const campaignParams = z.object({ id: idInUrl('Campaign not found', 'CAMPAIGN_NOT_FOUND', 404) });

// ---------- Admin ----------

// GET /api/v1/admin/campaigns?status=&type=&search=&page=&limit=
export const adminCampaignsRequest = {
  query: z.object({
    status: choice('status', ['all', ...CAMPAIGN_STATUSES], 'all'),
    type: choice('type', ['all', ...CAMPAIGN_TYPES], 'all'),
    search: searchText,
    ...paging(10, 50),
  }),
};

// POST /api/v1/admin/campaigns
export const createCampaignRequest = { body: campaignBody };

// GET /api/v1/admin/campaigns/:id   DELETE /api/v1/admin/campaigns/:id
export const campaignRequest = { params: campaignParams };

// PUT /api/v1/admin/campaigns/:id
export const updateCampaignRequest = { params: campaignParams, body: campaignBody };

// PATCH /api/v1/admin/campaigns/:id/pause | resume | cancel   { note? }
export const campaignActionRequest = {
  params: campaignParams,
  body: z.strictObject({ note: lineOfText('Note', { max: 300 }).optional() }).optional(),
};

// PUT /api/v1/admin/campaigns/:id/banner   multipart/form-data, the picture in "images"
export const campaignBannerRequest = { params: campaignParams };

// GET /api/v1/admin/campaigns/product-options?search=&category=&startAt=&endAt=&exclude=&page=&limit=
export const campaignProductOptionsRequest = {
  query: z.object({
    search: searchText,
    category: optionalInUrl(z.string('category must be text').trim().toLowerCase().max(100, 'category is too long').default('')),
    startAt: optionalInUrl(moment('start').optional()),
    endAt: optionalInUrl(moment('end').optional()),
    exclude: optionalInUrl(objectId('exclude must be a campaign id').optional()),
    ...paging(12, 50),
  }),
};

// ---------- Customers ----------

const slugParams = z.object({
  slug: z
    .string('Campaign not found')
    .toLowerCase()
    .refine((v) => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v) && v.length <= 100, { error: 'Campaign not found', params: { code: 'CAMPAIGN_NOT_FOUND', status: 404 } }),
});

// GET /api/v1/campaigns/:slug
export const publicCampaignRequest = { params: slugParams };

// GET /api/v1/campaigns/:slug/products?category=&search=&sort=&page=&limit=
export const publicCampaignProductsRequest = {
  params: slugParams,
  query: z.object({
    category: optionalInUrl(z.string('category must be text').trim().toLowerCase().max(100, 'category is too long').default('')),
    search: searchText,
    sort: choice('sort', ['discount', 'price_asc', 'price_desc', 'ending_stock', 'newest'], 'discount'),
    ...paging(12, 48),
  }),
};

// POST /api/v1/cart/prices   { items: [{ productId, quantity }] }
export const cartPricesRequest = { body: z.strictObject({ items: cartItems }) };
