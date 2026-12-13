// /api/wishlist
import type { ApiOk, IsoDate, PageOptions, PaginationMeta, SortOptions } from './common.ts';
import type { Product } from './product.ts';

/** available: can be ordered now. unavailable: taken off sale by the shop. */
export type WishlistItemStatus = 'available' | 'out_of_stock' | 'coming_soon' | 'discontinued' | 'unavailable';

/** A product that was taken off sale comes with just these. */
export type OffSaleProduct = Pick<Product, 'id' | 'title' | 'brand' | 'image'>;

export type WishlistItem =
  | { status: Exclude<WishlistItemStatus, 'unavailable'>; product: Product; addedAt: IsoDate }
  | { status: 'unavailable'; product: OffSaleProduct; addedAt: IsoDate };

/** Query of GET /wishlist. sortBy: addedAt, name, price, discount or rating. */
export interface WishlistQuery extends PageOptions, SortOptions {}

export interface WishlistPageData extends PaginationMeta {
  items: WishlistItem[];
  limit: number;
}

/** GET /wishlist */
export type WishlistResponse = ApiOk<WishlistPageData>;

/** GET /wishlist/ids. Newest first. */
export type WishlistIdsResponse = ApiOk<{ productIds: string[]; count: number }>;

/** GET /wishlist/count */
export type WishlistCountResponse = ApiOk<{ count: number }>;

/** GET /wishlist/check/:productId */
export type WishlistCheckResponse = ApiOk<{ productId: string; saved: boolean }>;

/** POST /wishlist/add */
export interface AddToWishlistRequest {
  productId: string;
}

export type AddToWishlistResponse = ApiOk<{ message: string; productId: string; added: boolean; count: number }>;

/** DELETE /wishlist/remove/:productId */
export type RemoveFromWishlistResponse = ApiOk<{ message: string; productId: string; removed: boolean; count: number }>;

/** POST /wishlist/merge: products saved on a device before signing in. */
export interface MergeWishlistRequest {
  productIds: string[];
}

/** `added`: how many were new. */
export type MergeWishlistResponse = ApiOk<{ added: number; productIds: string[]; count: number }>;

/** DELETE /wishlist/clear */
export type ClearWishlistResponse = ApiOk<{ message: string; count: number }>;
