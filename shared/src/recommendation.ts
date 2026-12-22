// Product recommendations on the product page (docs/RECOMMENDATIONS.md): Frequently Bought Together,
// Similar Products and Customers Also Bought. Worked out by the server from orders and product data with
// plain, configurable rules; nothing here is machine learning and no score is an accuracy.
import type { ApiOk } from './common.ts';
import type { Product } from './product.ts';

export interface RecommendedProduct {
  product: Product;
  /** How well it fits, 0-100 for Similar, otherwise the count behind it (orders or customers). */
  score: number;
  /** Why it is shown, in words, e.g. "Bought together in 4 orders" or "Same brand · Shares tags: wireless". */
  reason: string;
  /** Frequently Bought Together and Customers Also Bought: orders (or customers) behind it. */
  count?: number;
  /** Frequently Bought Together: from real orders ('history') or, without enough of them, a related product. */
  basis?: 'history' | 'related';
}

export interface FrequentlyBoughtTogether {
  /** The product being viewed, with its current price and stock. */
  product: Product;
  items: RecommendedProduct[];
  /** history: every item comes from orders; related: none do; mixed: some do. */
  basis: 'history' | 'related' | 'mixed';
}

/** GET /api/v1/recommendations/:productId : every section at once, without a product twice across them. */
export type ProductRecommendationsResponse = ApiOk<{
  frequentlyBoughtTogether: FrequentlyBoughtTogether;
  similar: RecommendedProduct[];
  customersAlsoBought: RecommendedProduct[];
}>;

/** GET /api/v1/recommendations/:productId/frequently-bought-together */
export type FrequentlyBoughtTogetherResponse = ApiOk<FrequentlyBoughtTogether>;

/** GET /api/v1/recommendations/:productId/similar and /customers-also-bought */
export type RecommendationListResponse = ApiOk<{ items: RecommendedProduct[] }>;

export interface RecommendationQuery {
  limit?: number;
}

/** POST /api/v1/recommendations/cart-check : before adding several products to the cart at once. */
export interface CartCheckRequest {
  productIds: string[];
}

export interface CartCheckItem {
  productId: string;
  /** With the price and stock from the database; null when the product is gone. */
  product: Product | null;
  orderable: boolean;
  /** Why it can't be added, e.g. "Out of stock". */
  problem?: string;
}

export type CartCheckResponse = ApiOk<{ items: CartCheckItem[] }>;
