import type { IsoDate } from './common.ts';
import type { PriceDrop } from './customerAlert.ts';
import type { Product } from './product.ts';
import type { WishlistItemStatus } from './wishlist.ts';

// Scheduled flash sales and campaigns (docs/CAMPAIGNS.md). Admins plan them; customers see the active and
// upcoming ones. Whether a campaign is running is always decided by the server's clock.

/** The `success: true` every reply has (see ApiOk). */
interface Ok {
  success: true;
}

export type CampaignType = 'flash_sale' | 'seasonal' | 'festival' | 'special' | 'clearance' | 'custom';

/**
 * draft: being prepared, never shown. scheduled: waiting for its start. active: running now. paused: stopped
 * for a while by an admin. completed: its end has passed. cancelled: stopped for good by an admin.
 */
export type CampaignStatus = 'draft' | 'scheduled' | 'active' | 'paused' | 'completed' | 'cancelled';

/** percentage: % off the selling price. fixed_amount: taka off it. fixed_price: the price during the campaign. */
export type CampaignDiscountType = 'percentage' | 'fixed_amount' | 'fixed_price';

// ---------- On products ----------

/** A campaign that changes a product's price right now (on products in every customer-facing list). */
export interface ProductCampaign {
  id: string;
  slug: string;
  name: string;
  type: CampaignType;
  /** What the customer pays during the campaign. The product's `price` is this already. */
  price: number;
  /** The product's selling price without the campaign. The product's `oldPrice` is this. */
  regularPrice: number;
  /** % below the regular price. */
  discount: number;
  endsAt: IsoDate;
  /** Units the campaign has for this product; null: no separate limit (the product's own stock). */
  allocated: number | null;
  /** Left at the campaign price; null without a separate limit. */
  remaining: number | null;
  /** Nothing left at the campaign price: `price` is the regular price again. */
  soldOut: boolean;
  /** Per customer, over all their orders; null: only the usual limit per order. */
  maxPerCustomer: number | null;
}

// ---------- Customer pages ----------

export interface PublicCampaign {
  id: string;
  slug: string;
  name: string;
  description: string;
  bannerImage: string;
  type: CampaignType;
  /** Only ever 'scheduled' (upcoming) or 'active' here. */
  status: 'scheduled' | 'active';
  startAt: IsoDate;
  endAt: IsoDate;
  productCount: number;
  /** The largest discount in it, in %. */
  maxDiscount: number;
}

/** One product of a campaign page. For upcoming campaigns `product` has its regular prices. */
export interface CampaignProductView {
  product: Product;
  campaignPrice: number;
  regularPrice: number;
  discount: number;
  allocated: number | null;
  sold: number;
  remaining: number | null;
  soldOut: boolean;
  maxPerCustomer: number | null;
}

export interface CampaignListResponse extends Ok {
  campaigns: PublicCampaign[];
  /** The server's clock, so countdowns don't depend on the visitor's. */
  serverTime: IsoDate;
}

/** The active campaigns and the upcoming ones together (homepage, /campaigns). */
export interface CampaignOverviewResponse extends Ok {
  active: PublicCampaign[];
  upcoming: PublicCampaign[];
  serverTime: IsoDate;
}

export interface CampaignResponse extends Ok {
  campaign: PublicCampaign;
  serverTime: IsoDate;
}

export type CampaignProductSort = 'discount' | 'price_asc' | 'price_desc' | 'ending_stock' | 'newest';

export interface CampaignProductQuery {
  category?: string;
  search?: string;
  sort?: CampaignProductSort;
  page?: number | string;
  limit?: number | string;
}

export interface CampaignProductsResponse extends Ok {
  products: CampaignProductView[];
  /** The categories of the campaign's products, for the filter. */
  categories: { slug: string; count: number }[];
  total: number;
  page: number;
  pages: number;
  serverTime: IsoDate;
}

// ---------- Cart ----------

/** What one cart line costs now, worked out by the server. */
export interface CartLinePrice {
  productId: string;
  price: number;
  /** The selling price without a campaign. */
  regularPrice: number;
  /** The campaign that sets `price`, if any. */
  campaign: ProductCampaign | null;
  /** How many more this account may buy at the campaign price (null: no limit or not signed in). */
  campaignAllowance: number | null;
  /** What is left to buy. */
  stock: number;
  /** Some are left, but not more than the product's low-stock limit. */
  lowStock: boolean;
  status: Exclude<WishlistItemStatus, 'unavailable'>;
  /** The last time it got cheaper, while that still holds. Compare `at` with when it went in the cart. */
  priceDrop: PriceDrop | null;
}

export interface CartPricesRequest {
  items: { productId: string; quantity: number }[];
}

/** Products that were deleted or taken off sale are missing. */
export interface CartPricesResponse extends Ok {
  prices: CartLinePrice[];
  serverTime: IsoDate;
}

// ---------- Admin ----------

export interface CampaignProductInput {
  productId: string;
  discountType: CampaignDiscountType;
  discountValue: number;
  /** null / missing: no separate limit, the product's own stock is used. */
  allocatedStock?: number | null;
  /** null / missing: no limit per customer beyond the usual one per order. */
  maxPerCustomer?: number | null;
}

export interface SaveCampaignRequest {
  name: string;
  description?: string;
  /** An https link; a file can be uploaded afterwards with PUT /:id/banner. '' removes it. */
  bannerImage?: string;
  type: CampaignType;
  startAt: IsoDate;
  endAt: IsoDate;
  /** draft keeps it hidden; scheduled publishes it (it starts by itself at startAt). */
  status: 'draft' | 'scheduled';
  products: CampaignProductInput[];
}

export interface AdminCampaignProduct {
  id: string;
  productId: string;
  title: string;
  image: string;
  brand: string;
  category: string;
  /** The product's selling price now, and its price list (`oldPrice`) if higher. */
  sellingPrice: number;
  oldPrice: number | null;
  stock: number;
  discountType: CampaignDiscountType;
  discountValue: number;
  /** The campaign price at the product's current selling price. */
  campaignPrice: number;
  discount: number;
  allocatedStock: number | null;
  soldQuantity: number;
  remaining: number | null;
  maxPerCustomer: number | null;
  /** The product can't be ordered now (deleted, draft, archived, unavailable). */
  unavailable: boolean;
}

export interface CampaignStatusEvent {
  status: CampaignStatus;
  at: IsoDate;
  /** 'system' when the schedule moved it on. */
  by: string;
  note: string;
}

export interface CampaignPerformance {
  orders: number;
  units: number;
  revenue: number;
  /** Units sold ÷ units allocated, in %; null without limits. */
  sellThrough: number | null;
  /** Product page views of its products during the campaign ÷ orders; null without views. */
  conversionRate: number | null;
  views: number;
}

export interface AdminCampaign {
  id: string;
  slug: string;
  name: string;
  description: string;
  bannerImage: string;
  type: CampaignType;
  /** As the clock says now (also before the scheduler has saved it). */
  status: CampaignStatus;
  startAt: IsoDate;
  endAt: IsoDate;
  productCount: number;
  createdBy: string;
  createdAt: IsoDate;
  updatedAt: IsoDate;
  /** Has orders: can't be deleted, only cancelled. */
  hasOrders: boolean;
}

export interface AdminCampaignDetails extends AdminCampaign {
  products: AdminCampaignProduct[];
  history: CampaignStatusEvent[];
  performance: CampaignPerformance;
}

export type CampaignStatusFilter = 'all' | CampaignStatus;

export interface AdminCampaignQuery {
  status?: CampaignStatusFilter;
  type?: CampaignType | 'all';
  search?: string;
  page?: number | string;
  limit?: number | string;
}

export interface CampaignSummary {
  total: number;
  active: number;
  scheduled: number;
  completed: number;
  revenue: number;
  orders: number;
}

export interface AdminCampaignListResponse extends Ok {
  campaigns: AdminCampaign[];
  summary: CampaignSummary;
  total: number;
  page: number;
  pages: number;
  serverTime: IsoDate;
}

export interface AdminCampaignResponse extends Ok {
  campaign: AdminCampaignDetails;
  serverTime: IsoDate;
}

export interface SaveCampaignResponse extends AdminCampaignResponse {
  message: string;
  /** The banner was saved on the server because Cloudinary was unavailable. */
  warning?: string;
}

/** Products an admin can add to a campaign. */
export interface CampaignProductOption {
  id: string;
  title: string;
  image: string;
  brand: string;
  category: string;
  sellingPrice: number;
  oldPrice: number | null;
  stock: number;
  /** In another campaign that overlaps: its name. */
  busyIn: string | null;
}

export interface CampaignProductOptionsQuery {
  search?: string;
  category?: string;
  /** To find overlaps: the planned window, and the campaign being edited. */
  startAt?: string;
  endAt?: string;
  exclude?: string;
  page?: number | string;
  limit?: number | string;
}

export interface CampaignProductOptionsResponse extends Ok {
  products: CampaignProductOption[];
  categories: string[];
  total: number;
  page: number;
  pages: number;
}

export interface CampaignActionRequest {
  note?: string;
}
