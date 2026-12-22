// A seller's low-stock and sold-out alerts: /api/v1/seller/inventory-alerts (docs/INVENTORY_ALERTS.md).
import type { ApiOk, IsoDate, PageOptions, PaginatedResponse } from './common.ts';

/** low_stock: 1 up to the product's own limit is left. sold_out: nothing is left. */
export type InventoryAlertType = 'low_stock' | 'sold_out';

/** What a product's stock was when it was last looked at. An alert is made when this changes. */
export type InventoryAlertStatus = 'normal' | InventoryAlertType;

/** One alert: a notification of the seller about one product, as it was at that moment. */
export interface InventoryAlert {
  id: string;
  type: InventoryAlertType;
  title: string;
  message: string;
  productId: string;
  /** As it is called now, or as it was called then when the product was deleted. */
  productName: string;
  image: string;
  /** What was left at that moment. null for alerts from before this was kept. */
  stockQuantity: number | null;
  isRead: boolean;
  readAt: IsoDate | null;
  createdAt: IsoDate;
  updatedAt: IsoDate;
  /** Where the seller changes the product. null: it was deleted. */
  link: string | null;
}

/** Query of GET /seller/inventory-alerts. Newest first. */
export interface InventoryAlertQuery extends PageOptions {
  type?: InventoryAlertType | 'all';
  status?: 'all' | 'unread' | 'read';
  search?: string;
}

/** GET /seller/inventory-alerts. `unread`: of all alerts, whatever the filters. */
export type InventoryAlertListResponse = PaginatedResponse<'alerts', InventoryAlert> & { unread: number };

/** Counted from the stock as it is now. */
export interface InventoryAlertSummary {
  lowStock: number;
  soldOut: number;
  /** Both together. */
  needRestocking: number;
  /** All products on sale. */
  products: number;
  /** Alerts the seller hasn't read. */
  unread: number;
}

/** GET /seller/inventory-alerts/summary */
export type InventoryAlertSummaryResponse = ApiOk<{ summary: InventoryAlertSummary }>;

/** A product that is low or sold out right now. */
export interface InventoryAlertProduct {
  id: string;
  title: string;
  image: string;
  /** '' without one. */
  sku: string;
  stock: number;
  lowStockThreshold: number;
  alertType: InventoryAlertType;
  /** false: hidden from the shop. */
  isActive: boolean;
  updatedAt: IsoDate;
}

export type InventoryAlertSort = 'stock' | 'recent' | 'name';

/** Query of GET /seller/inventory-alerts/products. `search`: name, brand or SKU. */
export interface InventoryAlertProductQuery extends PageOptions {
  type?: InventoryAlertType | 'all';
  search?: string;
  sort?: InventoryAlertSort;
}

/** GET /seller/inventory-alerts/products */
export type InventoryAlertProductListResponse = PaginatedResponse<'products', InventoryAlertProduct>;

/** GET /seller/inventory-alerts/:id */
export type InventoryAlertResponse = ApiOk<{ alert: InventoryAlert }>;

/** PATCH /seller/inventory-alerts/:id/read. `unread`: all unread notifications of the account (the bell). */
export type ReadInventoryAlertResponse = ApiOk<{ alert: InventoryAlert; unread: number }>;

/** PATCH /seller/inventory-alerts/read-all. Only the alerts: other notifications stay unread. */
export type ReadAllInventoryAlertsResponse = ApiOk<{ message: string; updated: number; unread: number }>;

/** PATCH /seller/products/:id/low-stock-threshold. 0: only told when it is sold out. */
export interface UpdateLowStockThresholdRequest {
  lowStockThreshold: number;
}

export type UpdateLowStockThresholdResponse = ApiOk<{
  message: string;
  product: { id: string; title: string; stock: number; lowStockThreshold: number; alertStatus: InventoryAlertStatus };
}>;
