// The homepage's product shelves (docs/HOMEPAGE_SHELVES.md): Flash Deals, New Arrivals, Trending Products,
// Best Sellers, Under 500 Tk and For You. Every shelf is worked out by the server from real data: prices and
// deals from the products, popularity from counted views, carts, wishlists and orders, sales from delivered
// orders. Nothing is made up.
import type { ApiOk, IsoDate, PaginationMeta } from './common.ts';
import type { ProductViewSource } from './discovery.ts';
import type { Product } from './product.ts';

export type ShelfKey = 'flashDeals' | 'newArrivals' | 'trending' | 'bestSellers' | 'under500' | 'forYou';

/** In URLs: /api/v1/homepage/<slug>, /collections/<slug>. */
export type ShelfSlug = 'flash-deals' | 'new-arrivals' | 'trending' | 'best-sellers' | 'under-500' | 'for-you';

/**
 * For You: personal (from the account's own orders, wishlist, views and carts) or popular (a guest, or an
 * account with no history yet: trending, then the newest products).
 */
export type RecommendationBasis = 'personal' | 'popular';

export interface Shelf {
  key: ShelfKey;
  products: Product[];
  /** How many there are in all (View All). */
  total: number;
  /** Trending: each product's score; Best Sellers: units sold. Same order as `products`. */
  scores?: number[];
  /** For You only. */
  basis?: RecommendationBasis;
  /** For You, personal: the categories it was based on, e.g. ["Phones", "Audio"]. */
  interests?: string[];
  /** The shelf couldn't be loaded this time; the others still could. */
  failed?: boolean;
}

/** GET /api/v1/homepage/shelves */
export interface HomepageShelvesQuery {
  /** Products per shelf, 1-20 (default 12). */
  limit?: number;
}

export type HomepageShelvesResponse = ApiOk<{
  shelves: Record<ShelfKey, Shelf>;
  /** The server's clock, for countdowns that don't depend on the device's clock. */
  serverTime: IsoDate;
}>;

/** GET /api/v1/homepage/<slug>?page=&limit= */
export interface ShelfPageQuery {
  page?: number;
  limit?: number;
}

export type ShelfPageResponse = ApiOk<PaginationMeta & Omit<Shelf, 'total'> & { serverTime: IsoDate }>;

export type ProductEventType = 'view' | 'cart';

/** POST /api/v1/homepage/events. Counted only with analytics consent (X-Analytics-Consent: granted). */
export interface ProductEventRequest {
  productId: string;
  type: ProductEventType;
  /** Views only: the page the product was opened from. Left out: direct. */
  source?: ProductViewSource;
}
