import type { InventoryAlertProductQuery, InventoryAlertQuery, InventoryAlertSort, InventoryAlertType, UpdateLowStockThresholdRequest } from '@shopsphere/shared';
import * as z from 'zod';
import { choice, idInUrl, paging, searchText } from './commonValidator.ts';
import { lowStockLimit } from './productValidator.ts';

// A seller's low-stock and sold-out alerts (/api/v1/seller/inventory-alerts, docs/INVENTORY_ALERTS.md).

const TYPES = ['all', 'low_stock', 'sold_out'] as const satisfies readonly (InventoryAlertType | 'all')[];
const STATUSES = ['all', 'unread', 'read'] as const satisfies readonly InventoryAlertQuery['status'][];
const SORTS = ['stock', 'recent', 'name'] as const satisfies readonly InventoryAlertSort[];

// GET /api/v1/seller/inventory-alerts
export const listInventoryAlertsRequest = {
  query: z.object({
    type: choice('type', TYPES, 'all'),
    status: choice('status', STATUSES, 'all'),
    search: searchText,
    ...paging(10),
  }) satisfies z.ZodType<Required<InventoryAlertQuery>>,
};
export type AlertFilters = z.output<typeof listInventoryAlertsRequest.query>;

// GET /api/v1/seller/inventory-alerts/products
export const listAlertProductsRequest = {
  query: z.object({
    type: choice('type', TYPES, 'all'),
    search: searchText,
    sort: choice('sort', SORTS, 'stock'),
    ...paging(10),
  }) satisfies z.ZodType<Required<InventoryAlertProductQuery>>,
};
export type AlertProductFilters = z.output<typeof listAlertProductsRequest.query>;

// GET /api/v1/seller/inventory-alerts/:id and PATCH .../:id/read   Another seller's answers like one that doesn't exist.
export const inventoryAlertRequest = {
  params: z.object({ id: idInUrl('This alert no longer exists', 'NOT_FOUND', 404) }),
};

// PATCH /api/v1/seller/products/:id/low-stock-threshold
export const updateLowStockThresholdRequest = {
  params: z.object({ id: idInUrl('Product not found', 'PRODUCT_NOT_FOUND', 404) }),
  body: z.strictObject({ lowStockThreshold: lowStockLimit } satisfies Record<keyof UpdateLowStockThresholdRequest, z.ZodType>),
};
