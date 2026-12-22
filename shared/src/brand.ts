// /api/v1/brands and /api/v1/admin/brands
import type { ApiOk, FilterOptions, IsoDate, PageOptions, PaginatedResponse } from './common.ts';
import type { ProductFacets, ProductList } from './product.ts';

/** A brand as customers see it. Only active brands are ever sent. */
export interface Brand {
  id: string;
  name: string;
  /** Its page is /brand/<slug>. */
  slug: string;
  description: string;
  /** '' when it has none. */
  logo: string;
  banner: string;
  /** The brand's own site; '' when it has none. */
  website: string;
  /** Products listed in the shop. */
  productCount: number;
}

/** Query of GET /brands */
export interface BrandQuery extends PageOptions {
  /** Part of the name. */
  search?: string;
}

/** GET /brands. By name. */
export type BrandPageResponse = PaginatedResponse<'brands', Brand> & { limit: number };

/** A brand in a list to choose from. */
export interface BrandOption {
  id: string;
  name: string;
  slug: string;
  logo: string;
  isActive: boolean;
}

/** GET /brands/search?q=&limit=. Without `q`: the first ones by name. */
export type BrandSearchResponse = ApiOk<{ brands: BrandOption[] }>;

/** GET /brands/:slug */
export type BrandDetailsResponse = ApiOk<{ brand: Brand }>;

/** GET /brands/:slug/products. Takes the filters and orders of GET /products. */
export type BrandProductsResponse = ApiOk<ProductList & { facets: ProductFacets }>;

/** The brand on a product's page, when that brand has a page of its own. */
export interface ProductBrand {
  name: string;
  slug: string;
  logo: string;
}

// ---------- Admin ----------

/** Inactive ones too. */
export interface AdminBrand extends Brand {
  isActive: boolean;
  /** Products of the brand in any status: drafts, archived and hidden ones too. */
  totalProductCount: number;
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

export type BrandStatusFilter = 'all' | 'active' | 'inactive';

/** Query of GET /admin/brands */
export type AdminBrandQuery = FilterOptions<BrandStatusFilter>;

/** GET /admin/brands */
export type AdminBrandListResponse = PaginatedResponse<'brands', AdminBrand> & { counts: Record<BrandStatusFilter, number> };

/** GET /admin/brands/:id */
export type AdminBrandResponse = ApiOk<{ brand: AdminBrand }>;

/** POST /brands. Uploaded pictures go next to these fields, in "logo" and "banner" (multipart). */
export interface CreateBrandRequest {
  name: string;
  /** '' or left out: made from the name. */
  slug?: string;
  description?: string;
  website?: string;
  isActive?: boolean;
  /** A link to a picture; '' removes it. */
  logo?: string;
  banner?: string;
}

/** PUT /brands/:id. Only the fields sent are changed. */
export type UpdateBrandRequest = Partial<CreateBrandRequest>;

/** PATCH /brands/:id/status */
export interface UpdateBrandStatusRequest {
  isActive: boolean;
}

export type SaveBrandResponse = ApiOk<{
  message: string;
  brand: AdminBrand;
  /** Products that only had the brand's name until now, and belong to it since this change. */
  linkedProducts: number;
  /** Present when Cloudinary failed and a picture was saved on the server instead. */
  storage?: { warning: string };
}>;

/** Query of DELETE /brands/:id. One of the two is needed when the brand has products. */
export interface DeleteBrandQuery {
  /** The brand that takes over its products. */
  moveProductsTo?: string;
  /** Leave its products without a brand. */
  removeFromProducts?: boolean;
}

/** DELETE /brands/:id */
export type DeleteBrandResponse = ApiOk<{ message: string; changedProducts: number }>;
