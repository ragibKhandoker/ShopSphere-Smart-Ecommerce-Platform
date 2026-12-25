// /api/v1/products, and the admin's lists under /api/v1/admin/products
import type { ProductBrand } from './brand.ts';
import type { ProductCampaign } from './campaign.ts';
import type { Breadcrumb } from './category.ts';
import type { ApiOk, ApiResponse, FilterOptions, IsoDate, PageOptions, PaginatedResponse, PaginationMeta, SortOptions } from './common.ts';
import type { SellerModerationSummary } from './listingModeration.ts';

export type ProductStatus = 'active' | 'draft' | 'archived';
export type ProductVisibility = 'public' | 'unlisted';
export type ProductAvailability = 'available' | 'coming_soon' | 'discontinued';
export type StockStatus = 'in_stock' | 'low_stock' | 'out_of_stock';
export type ImageProvider = 'cloudinary' | 'local' | 'external';

/** A photo the product already has. */
export interface ProductImage {
  /** "legacy" for the one photo of a product made before multi-photo support. */
  id: string;
  public_id: string;
  secure_url: string;
  provider: ImageProvider;
  width?: number;
  height?: number;
  format?: string;
  bytes?: number;
  isPrimary: boolean;
  order: number;
}

/** How a product appears in search results and shared links (docs/SEO.md). Set by admins; what is empty is made from the product. */
export interface ProductSeo {
  seoTitle?: string;
  seoDescription?: string;
  /** An https picture for shared links, instead of the main photo. */
  seoImage?: string;
  /** For a copy of another page: that page's address on this site, "/product/..." or "/category/...". */
  canonicalPath?: string;
}

/** A product as customers get it. */
export interface Product extends ProductSeo {
  id: string;
  title: string;
  slug?: string;
  /** The brand's name; '' for a product without one. */
  brand: string;
  /** null / missing: not linked to a brand of the brand list. */
  brandId?: string | null;
  /** Product page: its brand, when that has a page (an active brand). */
  brandPage?: ProductBrand | null;
  /** Slug of the category it is in. */
  category: string;
  /** Product page: that category and the ones above it, main category first. */
  categoryPath?: Breadcrumb[];
  shortDescription?: string;
  description?: string;
  highlights?: string[];
  tags?: string[];
  sku?: string;
  /** What the customer pays. */
  price: number;
  /** Regular price, when higher than `price`. */
  oldPrice?: number;
  discount: number;
  rating: number;
  reviews: number;
  /** Product page: its customers' reviews, counted. null: none yet. */
  reviewSummary?: { rating: number; count: number } | null;
  stock: number;
  /** Only 'available' products can be ordered (missing on older products: available). */
  availability?: ProductAvailability;
  sold: number;
  /** The main photo. */
  image: string;
  images?: ProductImage[];
  isFlashSale?: boolean;
  /** When its flash deal ends; null / missing: no end set. */
  flashSaleEndsAt?: IsoDate | null;
  isBestSeller?: boolean;
  isNewArrival?: boolean;
  isFeatured?: boolean;
  /** unlisted: only for those who have the link. Missing on older products: public. */
  visibility?: ProductVisibility;
  /** When it was added to the shop. */
  createdAt?: IsoDate;
  /** Product page: the shop selling it (null = ShopSphere's own). Lists send just the seller's id. */
  seller?: { shopName: string; slug: string } | string | null;
  /** Customer-facing lists and pages: the campaign that sets its price right now (docs/CAMPAIGNS.md). */
  campaign?: ProductCampaign | null;
}

/** relevance: best match for a search, else the list's usual order. popular: most sold. discount: highest % off. */
export type ProductSort = 'relevance' | 'price_asc' | 'price_desc' | 'newest' | 'popular' | 'rating' | 'discount';

/** sale: below its regular price. The others are set by the store's admins. */
export type ProductDeal = 'sale' | 'flash' | 'featured' | 'best' | 'new';

/**
 * The filters of every product list. Values of one filter are alternatives; different filters must all
 * match. The numbers are sent as text.
 */
export interface ProductFilters {
  /** Slugs; their sub-categories are included. */
  category?: string[];
  brand?: string[];
  minPrice?: string;
  maxPrice?: string;
  /** This many stars or more. */
  rating?: string;
  /** in_stock includes low_stock. */
  stock?: StockStatus[];
  deal?: ProductDeal[];
}

/** Query of GET /products */
export interface ProductQuery extends ProductFilters, PageOptions, SortOptions {
  search?: string;
  flashSale?: boolean;
  bestSeller?: boolean;
  newArrival?: boolean;
  featured?: boolean;
  /** Comma-separated product ids. */
  ids?: string;
  sort?: ProductSort;
  /** Also send `facets`. */
  facets?: boolean;
}

/** The options of the filter panel. Each is counted with the other filters applied, but not its own. */
export interface ProductFacets {
  brands: { name: string; count: number }[];
  /** Slugs, with the products of their sub-categories. Empty categories are left out. */
  categories: { slug: string; count: number }[];
  /** null: no products. */
  price: { min: number; max: number } | null;
  /** Products with at least `rating` stars. */
  ratings: { rating: number; count: number }[];
  stock: Record<StockStatus, number>;
  deals: Record<ProductDeal, number>;
}

export interface ProductList extends PaginationMeta {
  products: Product[];
  limit: number;
}

/** GET /products. Sent without `success`. */
export type ProductListResponse = ProductList & { facets?: ProductFacets };

/** Query of GET /products/search-suggestions */
export interface SearchSuggestionQuery {
  /** Fewer than 2 characters: no suggestions. */
  search: string;
  /** Only in this category. */
  category?: string;
  limit?: number;
}

/** A product as the search box suggests it. */
export interface SearchSuggestion
  extends Pick<Product, 'id' | 'title' | 'brand' | 'price' | 'oldPrice' | 'discount' | 'image' | 'stock' | 'availability'> {
  /** '' when its category is hidden. */
  categoryName: string;
}

/** GET /products/search-suggestions. Best match first. */
export type SearchSuggestionsResponse = ApiOk<{ suggestions: SearchSuggestion[] }>;

/** GET /products/:id. Sent bare. */
export type ProductResponse = Product;

/** GET /products/brands. Sent bare. */
export type BrandListResponse = {
  name: string;
  count: number;
  /** Of its page; null when the name isn't in the brand list. */
  slug: string | null;
  logo: string;
}[];

// ---------- Creating and editing: sellers ----------

/** POST /products by a seller, as JSON with a photo link. */
export interface SellerProductRequest {
  title: string;
  /** A brand of the brand list; null: no brand. */
  brandId?: string | null;
  /** The brand's name, instead of its id. Sellers can only use names in the brand list. */
  brand?: string;
  category: string;
  description: string;
  highlights: string[];
  price: number;
  /** null clears the regular (crossed-out) price. */
  oldPrice: number | null;
  stock: number;
  /** Alert the seller at this many or fewer (0: only when sold out). Left out: 5, or as it is. */
  lowStockThreshold?: number;
  image: string;
  /** Why the price is unusual, when the price check asked (docs/PRICE_ANOMALY.md). Shown to admins only. */
  priceExplanation?: string;
}

// ---------- Creating and editing: admins ----------

/** One photo's place in the final gallery: an existing photo (by id) or the n-th new file. */
export type ImageLayoutEntry = { id: string; primary?: boolean } | { file: number; primary?: boolean };

/** POST /products by an admin: these fields as JSON in "data", the new photos in "images" (multipart). */
export interface CreateProductRequest {
  title: string;
  shortDescription: string;
  description: string;
  sku: string;
  /** A brand of the brand list; null: no brand. */
  brandId?: string | null;
  /** The brand's name, instead of its id. */
  brand?: string;
  category: string;
  regularPrice: number;
  /** null: no discount. */
  discountPrice: number | null;
  costPrice: number | null;
  stock: number;
  lowStockThreshold: number;
  availability: ProductAvailability;
  tags: string[];
  highlights: string[];
  isFeatured: boolean;
  isFlashSale: boolean;
  /** ISO time the flash deal ends; null: no end. */
  flashSaleEndsAt: string | null;
  isBestSeller: boolean;
  isNewArrival: boolean;
  status: ProductStatus;
  visibility: ProductVisibility;
  /** Search engines and shared links (docs/SEO.md). null or '': made from the product. */
  seoTitle?: string | null;
  seoDescription?: string | null;
  seoImage?: string | null;
  canonicalPath?: string | null;
  /** The team's own notes on what customers search for. Never on the site. */
  seoKeywords?: string[];
  imageLayout: ImageLayoutEntry[];
}

/** PUT /products/:id by an admin. Only the fields sent are changed. */
export type UpdateProductRequest = Partial<CreateProductRequest>;

/** PUT /products/:id by a seller. Only the fields sent are changed. */
export type UpdateSellerProductRequest = Partial<SellerProductRequest>;

/** A product as admins get it. */
export interface AdminProduct extends ProductSeo {
  /** On the edit form only. */
  seoKeywords?: string[];
  id: string;
  title: string;
  slug?: string;
  brand: string;
  brandId?: string | null;
  category: string;
  subcategory?: string;
  sku?: string;
  shortDescription?: string;
  description?: string;
  highlights?: string[];
  tags: string[];
  /** What the customer pays. */
  price: number;
  /** Regular price, when higher than `price`. */
  oldPrice?: number;
  regularPrice: number;
  discountPrice: number | null;
  discount: number;
  costPrice?: number;
  stock: number;
  lowStockThreshold: number;
  stockStatus: StockStatus;
  sold: number;
  rating: number;
  /** Missing on a draft without photos. */
  image?: string;
  images: ProductImage[];
  isFeatured: boolean;
  isFlashSale: boolean;
  flashSaleEndsAt?: IsoDate | null;
  isBestSeller: boolean;
  isNewArrival: boolean;
  status: ProductStatus;
  visibility: ProductVisibility;
  availability: ProductAvailability;
  isActive: boolean;
  /** null: ShopSphere's own. */
  seller: { shopName: string } | null;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

/** A product as its seller gets it. */
export interface SellerProduct {
  _id: string;
  id: string;
  /** An admin can take it off sale: draft or archived. */
  status: ProductStatus;
  sku?: string;
  /** The seller is alerted at this many or fewer. */
  lowStockThreshold: number;
  title: string;
  brand: string;
  brandId?: string | null;
  category: string;
  description: string;
  highlights: string[];
  price: number;
  oldPrice?: number;
  discount: number;
  stock: number;
  sold: number;
  rating: number;
  image: string;
  isActive: boolean;
  /** Listing moderation (docs/LISTING_MODERATION.md). Missing for products from before it. */
  moderation?: SellerModerationSummary;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

/** A product as saving it answers: with the seller's user id instead of the shop's name. */
export type SavedProduct = Omit<AdminProduct, 'seller'> & { seller?: string };

/** POST /products (201) and PUT /products/:id. `product` is also at the top level, for older clients. */
export type SaveProductResponse<P = SavedProduct> = ApiResponse<{ product: P }> & {
  message: string;
  product: P;
  /** Present when Cloudinary failed and photos were saved on the server instead. */
  storage?: { fallback: number; warning: string };
  /** Old photos that couldn't be deleted from storage. */
  cleanup?: { failed: number };
  /** Listing moderation: what the check decided (docs/LISTING_MODERATION.md). */
  moderation?: SellerModerationSummary;
};

// ---------- Admin lists ----------

/** Query of GET /admin/products */
export interface AdminProductQuery extends FilterOptions<'all' | ProductStatus> {
  stock?: 'all' | StockStatus;
  category?: string;
  sort?: string;
}

export type AdminProductCounts = Record<'all' | ProductStatus, number>;

/** GET /admin/products */
export type AdminProductListResponse = PaginatedResponse<'products', AdminProduct> & { counts: AdminProductCounts };

/** GET /admin/products/:id */
export type AdminProductResponse = ApiResponse<{ product: AdminProduct }> & { product: AdminProduct };

/** Photo limits, as configured on the server. */
export interface ImageSettings {
  maxImages: number;
  maxBytes: number;
  types: string[];
  /** Where photos go; none: uploads will fail. */
  storage: 'cloudinary' | 'local' | 'none';
}

/** GET /admin/product-settings */
export type ProductSettingsResponse = ApiOk<{ images: ImageSettings }>;
