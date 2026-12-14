import type { OrderStatus, ReviewSellerRequest, SellerStatus, ShopPhoto, StockFilter, UpdateShopRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { ORDER_STATUSES } from '../models/Order.ts';
import { loadCategoryTree } from '../services/categoryTree.ts';
import { businessType, shopName, shopSlug } from './authValidator.ts';
import { ALWAYS, PHONE_MESSAGE, PHONE_RE, choice, email, idInUrl, lineOfText, oneLine, onlySent, paging, phoneDigits, searchText } from './commonValidator.ts';
import { storeSlug } from './storeValidator.ts';

// The Seller Center (/api/seller) and the admin's seller review (/api/admin/sellers).

// ---------- Seller Center ----------

const PICK_CATEGORY = 'Choose a category from the list';

/** The slug of a category customers can see; '' for none. */
const shopCategory = z
  .string(PICK_CATEGORY)
  .overwrite((v) => oneLine(v).toLowerCase())
  .refine(async (slug) => !slug || (await loadCategoryTree()).bySlug.get(slug)?.visible, PICK_CATEGORY);

// PUT /api/seller/shop   Its status and its statistics can't be set: the server decides them.
// The fields after the description stay as they are when left out.
export const updateShopRequest = {
  body: z
    .strictObject({
      shopName,
      businessType,
      description: z
        .string('About your shop must be at most 500 characters')
        .trim()
        .max(500, 'About your shop must be at most 500 characters')
        .refine((v) => !/[<>{}$]/.test(v), 'About your shop contains invalid characters')
        .default(''),
      slug: storeSlug.optional(),
      category: shopCategory.optional(),
      location: lineOfText('Location', { max: 120 }).optional(),
      contactEmail: z.union([z.literal(''), email], 'Please enter a valid email address').optional(),
      contactPhone: phoneDigits(PHONE_MESSAGE).refine((v) => !v || PHONE_RE.test(v), PHONE_MESSAGE).optional(),
    } satisfies Record<keyof UpdateShopRequest, z.ZodType>)
    .transform(({ slug, ...shop }) => ({ slug, nameKey: shopSlug(shop.shopName), fields: onlySent(shop) })),
};

const SHOP_PHOTOS = ['logo', 'banner'] as const satisfies readonly ShopPhoto[];

// PUT and DELETE /api/seller/shop/photos/:photo   The photo itself is checked by services/imageStorage.ts.
export const shopPhotoRequest = {
  params: z.object({
    photo: z.enum(SHOP_PHOTOS, { error: 'Only a logo and a banner can be set' }),
  }),
};

export const STOCK_FILTERS = ['all', 'in_stock', 'low_stock', 'out_of_stock', 'hidden'] as const satisfies readonly StockFilter[];

// GET /api/seller/products
export const listSellerProductsRequest = {
  query: z.object({ stock: choice('stock', STOCK_FILTERS, 'all'), search: searchText, ...paging(12) }),
};

// GET /api/seller/products/:id
export const sellerProductRequest = {
  params: z.object({ id: idInUrl('Product not found', 'PRODUCT_NOT_FOUND', 404) }),
};

const ORDER_FILTERS = ['all', ...ORDER_STATUSES] as const satisfies readonly ('all' | OrderStatus)[];

// GET /api/seller/orders
export const listSellerOrdersRequest = {
  query: z.object({ status: choice('status', ORDER_FILTERS, 'all'), ...paging(10) }),
};

// ---------- Admin review ----------

export const SELLER_STATUSES = ['pending', 'approved', 'rejected'] as const satisfies readonly SellerStatus[];

// GET /api/admin/sellers
export const listSellersRequest = {
  query: z.object({ status: choice('status', SELLER_STATUSES, 'pending'), search: searchText, ...paging(10) }),
};

// PATCH /api/admin/sellers/:id/status
export const reviewSellerRequest = {
  params: z.object({ id: idInUrl('Seller not found', 'NOT_FOUND', 404) }),
  body: z
    .strictObject({
      status: z.enum(['approved', 'rejected'], 'Status must be approved or rejected'),
      reason: z.string('The reason must be a text').overwrite(oneLine).default(''),
    } satisfies Record<keyof ReviewSellerRequest, z.ZodType>)
    // The seller sees this, so a rejection always says why.
    .superRefine(({ status, reason }, ctx) => {
      if (status !== 'rejected' || typeof reason !== 'string') return;
      const problem =
        reason.length < 5 ? 'Tell the seller why (at least 5 characters)' : reason.length > 300 && 'Reason must be at most 300 characters';
      if (problem) ctx.addIssue({ code: 'custom', path: ['reason'], message: problem });
    }, ALWAYS)
    .transform(({ status, reason }) => ({ status, reason: status === 'rejected' ? reason : '' })),
};
