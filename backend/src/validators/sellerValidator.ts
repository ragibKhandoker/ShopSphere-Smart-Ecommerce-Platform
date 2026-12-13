import type { OrderStatus, ReviewSellerRequest, SellerStatus, StockFilter, UpdateShopRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { ORDER_STATUSES } from '../models/Order.ts';
import { businessType, shopName, shopSlug } from './authValidator.ts';
import { ALWAYS, choice, idInUrl, oneLine, paging, searchText } from './commonValidator.ts';

// The Seller Center (/api/seller) and the admin's seller review (/api/admin/sellers).

// ---------- Seller Center ----------

// PUT /api/seller/shop   The shop's status and address can't be set here: the server decides them.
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
    } satisfies Record<keyof UpdateShopRequest, z.ZodType>)
    .transform((shop) => ({ ...shop, slug: shopSlug(shop.shopName) })),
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
