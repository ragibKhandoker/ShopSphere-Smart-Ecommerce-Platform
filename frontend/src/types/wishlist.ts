// Shapes of the wishlist API (backend/src/controllers/wishlistController.ts).
import type { Product } from './catalog.ts';

/** available: can be ordered now. unavailable: taken off sale by the shop. */
export type WishlistItemStatus = 'available' | 'out_of_stock' | 'coming_soon' | 'discontinued' | 'unavailable';

/** A product that was taken off sale comes with just these. */
export type OffSaleProduct = Pick<Product, 'id' | 'title' | 'brand' | 'image'>;

export type WishlistItem =
  | { status: Exclude<WishlistItemStatus, 'unavailable'>; product: Product; addedAt: string }
  | { status: 'unavailable'; product: OffSaleProduct; addedAt: string };

export interface WishlistPageData {
  items: WishlistItem[];
  total: number;
  page: number;
  limit: number;
  pages: number;
}

export interface WishlistQuery {
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
  page?: number;
  limit?: number;
}
