import type { BrandStatusFilter, CreateBrandRequest, UpdateBrandStatusRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { MAX_BRAND_DESCRIPTION, MAX_BRAND_NAME } from '../models/Brand.ts';
import { SLUG_RE, slugFromName } from './categoryValidator.ts';
import {
  ALWAYS,
  choice,
  flag,
  formWithFiles,
  idInUrl,
  oneLine,
  onlySent,
  optionalInUrl,
  paging,
  refuseWith,
  requiredLine,
  searchText,
  webLink,
  withoutTags,
} from './commonValidator.ts';
import { productFilterQuery } from './productValidator.ts';

// What the brand endpoints (/api/v1/brands, /api/v1/admin/brands) accept.

const MAX_SLUG = 80;
const BAD_SLUG = 'Slug can only have lowercase letters, numbers and single dashes (e.g. samsung)';
/** Parts of the API's own addresses: GET /api/v1/brands/search. */
export const RESERVED_SLUGS = ['search'];

const pictureLink = z.literal('').or(webLink('Enter an image link starting with https://')).optional();

const fields = {
  name: requiredLine('Brand name', { min: 1, max: MAX_BRAND_NAME }),
  // '' : made from the name.
  slug: z
    .string(BAD_SLUG)
    .overwrite((v) => oneLine(v).toLowerCase())
    .max(MAX_SLUG, BAD_SLUG)
    .refine((v) => !v || SLUG_RE.test(v), BAD_SLUG)
    .refine((v) => !RESERVED_SLUGS.includes(v), 'This slug can’t be used. Choose another one.')
    .optional(),
  description: z
    .string('Description must be a text')
    .overwrite(withoutTags)
    .trim()
    .max(MAX_BRAND_DESCRIPTION, `Description must be at most ${MAX_BRAND_DESCRIPTION} characters`)
    .optional(),
  website: z.literal('').or(webLink('Enter the full address, starting with https://')).optional(),
  isActive: z.boolean('Status must be active or inactive').optional(),
  // Picture links. Uploaded files come separately; '' removes the picture.
  logo: pictureLink,
  banner: pictureLink,
} satisfies Record<keyof CreateBrandRequest, z.ZodType>;

const UNREADABLE = 'The brand data could not be read';

// POST /api/v1/brands
export const createBrandRequest = {
  body: formWithFiles(
    z.strictObject(fields).refine(({ name, slug }) => typeof name !== 'string' || !name || Boolean(slug) || slugFromName(name) !== '', {
      error: 'Type a slug in English letters for this name (e.g. samsung)',
      path: ['slug'],
      ...ALWAYS,
    }),
    UNREADABLE,
  ),
};

const inUrl = z.object({ id: idInUrl('Invalid brand id', 'INVALID_BRAND_ID') });

const NOT_FOUND = 'Brand not found';
/** A malformed address is a brand that doesn't exist. */
const slugInUrl = z.object({
  slug: z
    .string(NOT_FOUND)
    .toLowerCase()
    .refine((v) => v.length <= MAX_SLUG && SLUG_RE.test(v), { error: NOT_FOUND, ...refuseWith('BRAND_NOT_FOUND', 404) }),
});

// PUT /api/v1/brands/:id   Only the fields sent are changed.
export const updateBrandRequest = {
  params: inUrl,
  body: formWithFiles(
    z
      .strictObject(fields)
      .partial()
      .transform((sent) => onlySent(sent)),
    UNREADABLE,
  ),
};

// PATCH /api/v1/brands/:id/status
export const brandStatusRequest = {
  params: inUrl,
  body: z.strictObject({ isActive: z.boolean('isActive must be true or false') }) satisfies z.ZodType<UpdateBrandStatusRequest>,
};

// DELETE /api/v1/brands/:id?moveProductsTo=<brand id> or ?removeFromProducts=true
export const deleteBrandRequest = {
  params: inUrl,
  query: z.object({
    moveProductsTo: optionalInUrl(idInUrl('Choose another existing brand to move the products to', 'INVALID_TARGET').optional()),
    removeFromProducts: optionalInUrl(flag('removeFromProducts must be true or false').optional()),
  }),
};

// GET /api/v1/admin/brands/:id
export const brandRequest = { params: inUrl };

// GET /api/v1/brands
export const listBrandsRequest = { query: z.object({ search: searchText, ...paging(24, 60) }) };

// GET /api/v1/brands/search?q=
export const searchBrandsRequest = { query: z.object({ q: searchText, limit: paging(10, 30).limit }) };

// GET /api/v1/brands/:slug
export const brandBySlugRequest = { params: slugInUrl };

// GET /api/v1/brands/:slug/products
export const brandProductsRequest = { params: slugInUrl, query: productFilterQuery(12) };

const STATUS_FILTERS = ['all', 'active', 'inactive'] as const satisfies readonly BrandStatusFilter[];

// GET /api/v1/admin/brands
export const listAdminBrandsRequest = {
  query: z.object({ search: searchText, status: choice('status', STATUS_FILTERS, 'all'), ...paging(20) }),
};
