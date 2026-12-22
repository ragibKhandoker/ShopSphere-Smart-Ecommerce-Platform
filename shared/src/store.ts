// /api/v1/stores: a seller's public shop, as customers see it. Managing it is in seller.ts.
import type { ApiOk, IsoDate, PaginatedResponse, PageOptions } from './common.ts';
import type { BusinessType } from './user.ts';

export interface PublicStore {
  shopName: string;
  /** The current address. Different from the one asked for when the shop has moved since. */
  slug: string;
  /** Photo URLs, '' for none. */
  logo: string;
  banner: string;
  description: string;
  businessType: BusinessType;
  /** What it mainly sells; null when not given. */
  category: { slug: string; name: string } | null;
  location: string;
  contactEmail: string;
  contactPhone: string;
  /** An admin checked and approved the seller. */
  isVerified: boolean;
  memberSince: IsoDate;
}

export interface StoreStats {
  /** Listed in the shop now. */
  products: number;
  /** Units in delivered and paid orders. */
  sales: number;
  /** Average stars, one decimal; 0 without reviews. */
  rating: number;
  reviews: number;
  followers: number;
  views: number;
}

/** GET /stores/:slug */
export type StoreResponse = ApiOk<{ store: PublicStore }>;

/** GET /stores/:slug/stats */
export type StoreStatsResponse = ApiOk<{ stats: StoreStats }>;

/** GET, POST and DELETE /stores/:slug/follow */
export type StoreFollowResponse = ApiOk<{ following: boolean; followers: number }>;

// ---------- Reviews ----------

export type Stars = 1 | 2 | 3 | 4 | 5;

/** A review by someone who bought the product. */
export interface StoreReview {
  id: string;
  rating: number;
  comment: string;
  createdAt: IsoDate;
  /** Shortened: "Rahim A." */
  customer: { name: string; avatar: string };
  /** `id` is null when the product can't be opened any more. */
  product: { id: string | null; title: string; image: string };
}

/** Query of GET /stores/:slug/reviews */
export interface StoreReviewQuery extends PageOptions {
  /** Only reviews with this many stars. */
  rating?: number;
}

/** GET /stores/:slug/reviews. Newest first. `summary` is always about every review. */
export type StoreReviewsResponse = PaginatedResponse<'reviews', StoreReview> & {
  summary: { rating: number; reviews: number; stars: Record<Stars, number> };
};

// ---------- Writing reviews ----------

/** PUT /reviews: adds the customer's review of a product, or changes it. */
export interface SaveReviewRequest {
  productId: string;
  rating: number;
  comment?: string;
}

export interface MyReview {
  productId: string;
  rating: number;
  comment: string;
  updatedAt: IsoDate;
}

export type SaveReviewResponse = ApiOk<{ message: string; review: MyReview }>;

/** GET /reviews/mine?productIds=a,b */
export type MyReviewsResponse = ApiOk<{ reviews: MyReview[] }>;
