// Product Discovery Analytics (docs/PRODUCT_DISCOVERY_ANALYTICS.md): failed searches, most viewed and most wishlisted
// products. GET /api/v1/seller/analytics/{product-discovery-overview,failed-searches,product-views,wishlists} for one shop,
// and the admins' platform-wide GET /api/v1/admin/analytics/{product-overview,failed-searches,product-views,wishlists}.
// Aggregated figures only: no customer, account or address is ever part of an answer.
import type { AnalyticsPeriod } from './analytics.ts';
import type { ApiOk, IsoDate } from './common.ts';
import type { BucketUnit, Change } from './dashboard.ts';
import type { FilterCategory, FilterProduct } from './performance.ts';
import type { ProductDeal, StockStatus } from './product.ts';

/** From the browser's User-Agent, worked out by the API. */
export type DiscoveryDevice = 'desktop' | 'mobile' | 'tablet';

/** Where a product page was opened from (the page the shopper was on before). */
export type ProductViewSource = 'search' | 'category' | 'home' | 'recommendation' | 'wishlist' | 'store' | 'campaign' | 'direct' | 'other';

// ---------- Tracking (sent by the shop's pages, with analytics consent only) ----------

/** The filters a search's results were shown with. Only what the shop's filter panel offers. */
export interface SearchResultFilters {
  category?: string[];
  brand?: string[];
  minPrice?: number;
  maxPrice?: number;
  rating?: number;
  stock?: StockStatus[];
  deal?: ProductDeal[];
}

/**
 * POST /api/v1/search/results: the first page of a search's results was shown. The API works out how many products
 * it finds itself: a search is failed when the search with these filters finds none.
 */
export interface SearchResultEventRequest {
  keyword: string;
  filters?: SearchResultFilters;
}

// ---------- Shared pieces ----------

export type InsightTone = 'info' | 'good' | 'warning';

/** One finding, worked out from the period's real figures. Never a promise of what caused what. */
export interface DiscoveryInsight {
  kind: string;
  tone: InsightTone;
  title: string;
  detail: string;
  productId?: string;
  query?: string;
}

/** A product of the shop, as a table shows it. */
export interface DiscoveryProduct {
  productId: string;
  title: string;
  image: string;
  /** null when the product is no longer the shop's. */
  slug: string | null;
  category: string | null;
  /** null when the product is no longer the shop's (or, for admins, was deleted). */
  stock: number | null;
  /** The product's own price now (campaign prices aside); null when it is gone. */
  price: number | null;
  /** false: taken off sale (draft, archived, hidden) since; its past figures stay. */
  listed: boolean;
}

interface Paged {
  total: number;
  page: number;
  limit: number;
  pages: number;
}

/**
 * Whose figures: one shop (a seller's own products, and the searches related to it) or the whole platform (admins).
 */
export type DiscoveryScope = 'shop' | 'platform';

interface Retention {
  /** Days the events behind these figures are kept. */
  retentionDays: number;
  /** True when the period starts before the oldest day still kept: its first days can't be counted. */
  limitedByRetention: boolean;
}

// ---------- Failed searches ----------

export type FailedSearchSort = 'frequent' | 'recent' | 'growth';

/**
 * shop: only searches related to the seller's own categories or brands. platform: every search, for admins.
 */
export type SearchScope = 'shop' | 'platform';

export interface FailedSearchRow {
  /** Cleaned and in small letters: two spellings of one search are one row. */
  query: string;
  /** Counted failed searches in the period (one per searcher, search and filters per day). */
  frequency: number;
  previousFrequency: number;
  /** % against the period before; null when it had none. */
  growth: Change;
  uniqueSearchers: number;
  lastSearchedAt: IsoDate;
  /** The category the search was filtered by, or whose name it contains; null without one. */
  category: string | null;
  /** Failed searches per day, week or month of the period (trend[] of the answer). */
  trend: number[];
  /** The shop's products that share a word with the search: candidates for better names or tags. */
  suggestions: FilterProduct[];
}

export interface FailedSearchPoint {
  start: IsoDate;
  end: IsoDate;
  searches: number;
  failed: number;
}

export interface FailedSearchAnalytics extends Retention, Paged {
  period: AnalyticsPeriod;
  scope: SearchScope;
  totals: {
    searches: number;
    failed: number;
    /** failed ÷ searches × 100; null without searches. */
    failedRate: number | null;
    uniqueFailedQueries: number;
    previousSearches: number;
    previousFailed: number;
    previousFailedRate: number | null;
    searchesChange: Change;
    failedChange: Change;
    previousUniqueFailedQueries: number;
    uniqueFailedQueriesChange: Change;
  };
  mostFrequent: { query: string; frequency: number } | null;
  unit: BucketUnit;
  trend: FailedSearchPoint[];
  /** The categories failed searches of the period belong to, most failed first (up to 8). */
  byCategory: { category: string; failed: number; queries: number }[];
  rows: FailedSearchRow[];
  insights: DiscoveryInsight[];
  /** Categories to filter by. */
  categories: FilterCategory[];
}

// ---------- Product views ----------

/** least: the fewest views first, among the products viewed in the period. */
export type ProductViewSort = 'views' | 'least' | 'unique' | 'growth' | 'conversion' | 'wishlist';

/**
 * Estimated: signed-in customers (with analytics consent) who viewed the product in the period, and of them those who
 * paid for it within the attribution window after viewing it. A view doesn't prove why someone bought.
 */
export interface ConversionEstimate {
  /** buyers ÷ viewers × 100; null when no signed-in customer viewed it. */
  rate: number | null;
  buyers: number;
  viewers: number;
  /** False with fewer viewers than the minimum sample: treat the rate with care. */
  reliable: boolean;
}

export interface ProductViewRow extends DiscoveryProduct {
  /** Counted views: one per visitor per product per session window. */
  views: number;
  /** Different visitors. */
  uniqueViews: number;
  previousViews: number;
  growth: Change;
  /** In wishlists right now. */
  wishlistActive: number;
  /** Paid for in the period, cancelled and returned units left out. */
  unitsSold: number;
  conversion: ConversionEstimate;
}

export interface ViewPoint {
  start: IsoDate;
  end: IsoDate;
  views: number;
  uniqueViews: number;
}

export interface ProductViewAnalytics extends Retention, Paged {
  period: AnalyticsPeriod;
  scope: DiscoveryScope;
  totals: {
    views: number;
    uniqueViews: number;
    previousViews: number;
    previousUniqueViews: number;
    viewsChange: Change;
    uniqueChange: Change;
    productsViewed: number;
    conversion: ConversionEstimate;
  };
  unit: BucketUnit;
  trend: ViewPoint[];
  byCategory: { category: string; views: number; uniqueViews: number }[];
  bySource: { source: ProductViewSource; views: number }[];
  byDevice: { device: DiscoveryDevice; views: number }[];
  rows: ProductViewRow[];
  insights: DiscoveryInsight[];
  settings: { sessionMinutes: number; attributionDays: number; minConversionSample: number };
  categories: FilterCategory[];
  /** The shop's products to filter by; empty for the platform (too many to list). */
  products: FilterProduct[];
}

// ---------- Wishlists ----------

/** least: the fewest entries in wishlists now first. */
export type WishlistAnalyticsSort = 'active' | 'least' | 'growth' | 'additions' | 'sales' | 'stock';

export interface WishlistRow extends DiscoveryProduct {
  /** In wishlists right now, whenever it was added. */
  activeEntries: number;
  /** Times it was added in the period (adding it again after removing it counts again). */
  additions: number;
  removals: number;
  /** Different customers who added it in the period. */
  uniqueCustomers: number;
  previousAdditions: number;
  growth: Change;
  unitsSold: number;
}

export interface WishlistPoint {
  start: IsoDate;
  end: IsoDate;
  additions: number;
  removals: number;
}

export interface WishlistAnalytics extends Retention, Paged {
  period: AnalyticsPeriod;
  scope: DiscoveryScope;
  totals: {
    additions: number;
    removals: number;
    uniqueCustomers: number;
    /** All of the shop's products in wishlists right now: not limited to the period. */
    activeEntries: number;
    productsWishlisted: number;
    previousAdditions: number;
    additionsChange: Change;
  };
  mostWishlisted: { productId: string; title: string; activeEntries: number } | null;
  /** When additions and removals started being recorded; null before the first. */
  trackingSince: IsoDate | null;
  unit: BucketUnit;
  trend: WishlistPoint[];
  byCategory: { category: string; additions: number; removals: number; activeEntries: number }[];
  rows: WishlistRow[];
  insights: DiscoveryInsight[];
  categories: FilterCategory[];
  products: FilterProduct[];
}

// ---------- Overview ----------

export interface DiscoveryOverview {
  period: AnalyticsPeriod;
  scope: DiscoveryScope;
  searches: {
    total: number;
    failed: number;
    failedRate: number | null;
    previousFailedRate: number | null;
    /** Change in failed searches. */
    change: Change;
    uniqueFailedQueries: number;
    uniqueFailedQueriesChange: Change;
  };
  views: { total: number; unique: number; previous: number; change: Change };
  wishlists: { activeEntries: number; additions: number; previousAdditions: number; change: Change };
  insights: DiscoveryInsight[];
}

export type DiscoveryExportSection = 'failed-searches' | 'product-views' | 'wishlists';

export interface DiscoveryOverviewResponse extends ApiOk {
  analytics: DiscoveryOverview;
}
export interface FailedSearchResponse extends ApiOk {
  analytics: FailedSearchAnalytics;
}
export interface ProductViewResponse extends ApiOk {
  analytics: ProductViewAnalytics;
}
export interface WishlistAnalyticsResponse extends ApiOk {
  analytics: WishlistAnalytics;
}
