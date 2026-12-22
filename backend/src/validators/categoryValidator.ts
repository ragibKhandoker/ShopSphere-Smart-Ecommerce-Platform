import type { CreateCategoryRequest, UpdateCategoryStatusRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { slugify } from '../models/Product.js';
import { ALWAYS, OBJECT_ID_RE, formWithFiles, idInUrl, lineOfText, oneLine, onlySent, webLink } from './commonValidator.ts';
import { productFilterQuery } from './productValidator.ts';

// What the category endpoints (/api/v1/categories, /api/v1/admin/categories) accept.

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const BAD_SLUG = 'Slug can only have lowercase letters, numbers and single dashes (e.g. mens-fashion)';
const BAD_ORDER = 'Display order must be a whole number from 0 to 9999';

/** The slug a name turns into, or '' when it has no Latin letters or numbers (e.g. a Bangla name). */
export const slugFromName = (name: string) => slugify(name, '');

const fields = {
  name: lineOfText('Category name', { min: 2, max: 60 }),
  // '' : made from the name.
  slug: z
    .string(BAD_SLUG)
    .overwrite((v) => oneLine(v).toLowerCase())
    .max(80, BAD_SLUG)
    .refine((v) => !v || SLUG_RE.test(v), BAD_SLUG)
    .optional(),
  description: lineOfText('Description', { max: 500 }).optional(),
  // null: a main category. Whether the parent exists and fits is checked against the tree.
  parentId: z.preprocess(
    (v) => (v === '' ? null : v),
    z
      .string('Choose a parent category from the list')
      .regex(OBJECT_ID_RE, 'Choose a parent category from the list')
      .toLowerCase()
      .nullable()
      .optional(),
  ),
  displayOrder: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() ? Number(v) : v),
    z.number(BAD_ORDER).int(BAD_ORDER).min(0, BAD_ORDER).max(9999, BAD_ORDER).optional(),
  ),
  isActive: z.boolean('Status must be active or inactive').optional(),
  seoTitle: lineOfText('SEO title', { max: 70 }).optional(),
  seoDescription: lineOfText('SEO description', { max: 170 }).optional(),
  // A picture link. Uploaded files come separately; '' removes the picture.
  image: z.literal('').or(webLink('Enter an image link starting with https://')).optional(),
} satisfies Record<keyof CreateCategoryRequest, z.ZodType>;

/** The fields as the database names them: displayOrder is called `order` there. */
const stored = <T extends { displayOrder?: number }>({ displayOrder, ...rest }: T) => ({ ...rest, order: displayOrder });

const UNREADABLE = 'The category data could not be read';

// POST /api/v1/categories
export const createCategoryRequest = {
  body: formWithFiles(
    z
      .strictObject(fields)
      .refine(({ name, slug }) => typeof name !== 'string' || Boolean(slug) || slugFromName(name) !== '', {
        error: 'Type a slug in English letters for this name (e.g. mens-fashion)',
        path: ['slug'],
        ...ALWAYS,
      })
      .transform(stored),
    UNREADABLE,
  ),
};

const inUrl = z.object({ id: idInUrl('Invalid category id', 'INVALID_CATEGORY_ID') });
const slugInUrl = z.object({ slug: z.string('Category not found').max(200, 'This link is too long').toLowerCase() });

// PUT /api/v1/categories/:id   Only the fields sent are changed.
export const updateCategoryRequest = {
  params: inUrl,
  body: formWithFiles(z.strictObject(fields).partial().transform((v) => onlySent(stored(v))), UNREADABLE),
};

// PATCH /api/v1/categories/:id/status
export const categoryStatusRequest = {
  params: inUrl,
  body: z.strictObject({ isActive: z.boolean('isActive must be true or false') }) satisfies z.ZodType<UpdateCategoryStatusRequest>,
};

// DELETE /api/v1/categories/:id?moveProductsTo=<category id>
export const deleteCategoryRequest = {
  params: inUrl,
  query: z.object({
    moveProductsTo: idInUrl('Choose another existing category to move the products to', 'INVALID_TARGET').optional(),
  }),
};

// GET /api/v1/categories/:id, /:id/children and /api/v1/admin/categories/:id
export const categoryRequest = { params: inUrl };
// GET /api/v1/categories/slug/:slug
export const categoryBySlugRequest = { params: slugInUrl };
// GET /api/v1/categories/:id/products
export const categoryProductsRequest = { params: inUrl, query: productFilterQuery(24) };
// GET /api/v1/categories/slug/:slug/products
export const categoryProductsBySlugRequest = { params: slugInUrl, query: productFilterQuery(24) };
