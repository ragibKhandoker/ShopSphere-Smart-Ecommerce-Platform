import type {
  FulfillmentStatus,
  ReviewSellerRequest,
  SellerNoteFilter,
  SellerOrderRange,
  SellerOrderSort,
  SellerPaymentFilter,
  SellerSettableStatus,
  SellerStatus,
  ShopPhoto,
  StockFilter,
  UpdateSellerOrderRequest,
  UpdateShopRequest,
} from '@shopsphere/shared';
import * as z from 'zod';
import { FULFILLMENT_STATUSES } from '../models/Order.ts';
import { loadCategoryTree } from '../services/categoryTree.ts';
import { businessType, shopName, shopSlug } from './authValidator.ts';
import { ALWAYS, PHONE_MESSAGE, PHONE_RE, choice, dayInUrl, email, idInUrl, lineOfText, oneLine, onlySent, paging, phoneDigits, searchText, withoutTags } from './commonValidator.ts';
import { FAILED_WHY, failureReason, filledIn, shipmentDetails } from './orderValidator.ts';
import { storeSlug } from './storeValidator.ts';

// The Seller Center (/api/v1/seller) and the admin's seller review (/api/v1/admin/sellers).

// ---------- Seller Center ----------

const PICK_CATEGORY = 'Choose a category from the list';

/** The slug of a category customers can see; '' for none. */
const shopCategory = z
  .string(PICK_CATEGORY)
  .overwrite((v) => oneLine(v).toLowerCase())
  .refine(async (slug) => !slug || (await loadCategoryTree()).bySlug.get(slug)?.visible, PICK_CATEGORY);

// PUT /api/v1/seller/shop   Its status and its statistics can't be set: the server decides them.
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

// PUT and DELETE /api/v1/seller/shop/photos/:photo   The photo itself is checked by services/imageStorage.ts.
export const shopPhotoRequest = {
  params: z.object({
    photo: z.enum(SHOP_PHOTOS, { error: 'Only a logo and a banner can be set' }),
  }),
};

export const STOCK_FILTERS = ['all', 'in_stock', 'low_stock', 'out_of_stock', 'hidden'] as const satisfies readonly StockFilter[];

// GET /api/v1/seller/products
export const listSellerProductsRequest = {
  query: z.object({ stock: choice('stock', STOCK_FILTERS, 'all'), search: searchText, ...paging(12) }),
};

// GET /api/v1/seller/products/:id
export const sellerProductRequest = {
  params: z.object({ id: idInUrl('Product not found', 'PRODUCT_NOT_FOUND', 404) }),
};

const ORDER_FILTERS = ['all', ...FULFILLMENT_STATUSES] as const satisfies readonly ('all' | FulfillmentStatus)[];
const PAYMENT_FILTERS = ['all', 'paid', 'unpaid', 'pending', 'failed', 'refunded'] as const satisfies readonly SellerPaymentFilter[];
const ORDER_RANGES = ['all', 'today', '7d', '30d', 'custom'] as const satisfies readonly SellerOrderRange[];
const ORDER_SORTS = ['newest', 'oldest', 'value_high', 'value_low'] as const satisfies readonly SellerOrderSort[];

// GET /api/v1/seller/orders
export const listSellerOrdersRequest = {
  query: z
    .object({
      status: choice('status', ORDER_FILTERS, 'all'),
      payment: choice('payment', PAYMENT_FILTERS, 'all'),
      range: choice('range', ORDER_RANGES, 'all'),
      from: dayInUrl('from'),
      to: dayInUrl('to'),
      sort: choice('sort', ORDER_SORTS, 'newest'),
      search: searchText,
      ...paging(10),
    })
    .refine(({ range, from, to }) => range !== 'custom' || !from || !to || from <= to, {
      error: 'The first day must not be after the last one',
      path: ['from'],
    }),
};
export type SellerOrderFilters = z.output<typeof listSellerOrdersRequest.query>;

const NOTE_FILTERS = ['all', 'open'] as const satisfies readonly SellerNoteFilter[];

// GET /api/v1/seller/order-notes
export const listSellerNotesRequest = {
  query: z.object({ status: choice('status', NOTE_FILTERS, 'all'), search: searchText, ...paging(10) }),
};
export type SellerNoteFilters = z.output<typeof listSellerNotesRequest.query>;

// An order without the seller's products answers like one that doesn't exist.
const orderParams = z.object({ id: idInUrl('Order not found', 'NOT_FOUND', 404) });

// GET /api/v1/seller/orders/:id and /api/v1/seller/orders/:id/history
export const sellerOrderRequest = { params: orderParams };

const SETTABLE = ['confirmed', 'processing', 'packed', 'shipped', 'out_for_delivery', 'delivered', 'delivery_failed'] as const satisfies readonly SellerSettableStatus[];

// PATCH /api/v1/seller/orders/:id/status   No payment status or price: those are refused.
// Which status may follow which depends on the order: services/sellerOrders.ts.
export const updateSellerOrderRequest = {
  params: orderParams,
  body: z
    .strictObject({
      status: z.enum(SETTABLE, `Status must be one of: ${SETTABLE.join(', ')}`),
      note: lineOfText('The note', { max: 300 }).optional(),
      failureReason,
      shipment: shipmentDetails.optional(),
    } satisfies Record<keyof UpdateSellerOrderRequest, z.ZodType>)
    .refine(({ status, note }) => status !== 'delivery_failed' || Boolean(note), FAILED_WHY)
    .transform(({ status, note, failureReason: why, shipment }) => ({
      status,
      note,
      failureReason: status === 'delivery_failed' ? (why ?? 'OTHER') : undefined,
      shipment: status === 'shipped' ? filledIn(shipment) : undefined,
    })),
};

// ---------- Admin review ----------

export const SELLER_STATUSES = ['pending', 'approved', 'rejected'] as const satisfies readonly SellerStatus[];

// GET /api/v1/admin/sellers
export const listSellersRequest = {
  query: z.object({ status: choice('status', SELLER_STATUSES, 'pending'), search: searchText, ...paging(10) }),
};

// PATCH /api/v1/admin/sellers/:id/status
export const reviewSellerRequest = {
  params: z.object({ id: idInUrl('Seller not found', 'NOT_FOUND', 404) }),
  body: z
    .strictObject({
      status: z.enum(['approved', 'rejected'], 'Status must be approved or rejected'),
      reason: z.string('The reason must be a text').overwrite((v) => oneLine(withoutTags(v))).default(''),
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
