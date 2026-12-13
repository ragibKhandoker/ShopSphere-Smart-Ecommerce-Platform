// /api/categories and /api/admin/categories
import type { ApiOk, IsoDate, PageOptions, SortOptions } from './common.ts';
import type { ProductList } from './product.ts';

/** Where a category sits. Lists run from the main category down. */
export interface Breadcrumb {
  id: string;
  name: string;
  slug: string;
  /** URL path with its parents: "electronics/mobiles". */
  path: string;
}

export interface Category extends Breadcrumb {
  description: string;
  /** '' when it has no picture. */
  image: string;
  parentId: string | null;
  /** 1 = main category. */
  level: number;
  displayOrder: number;
  isActive: boolean;
  /** Products in it and its sub-categories. */
  productCount: number;
}

/** A category with its sub-categories. */
export interface CategoryNode extends Category {
  children: CategoryNode[];
}

/** GET /categories. Sent bare: a flat list, parents before their children. */
export type CategoryListResponse = Category[];

/** GET /categories/tree */
export type CategoryTreeResponse = ApiOk<{ categories: CategoryNode[] }>;

/** GET /categories/:id/children */
export type CategoryChildrenResponse = ApiOk<{ categories: Category[] }>;

export interface CategoryDetails {
  category: Category & { seoTitle: string; seoDescription: string };
  breadcrumbs: Breadcrumb[];
  children: Category[];
}

/** GET /categories/:id and /categories/slug/:slug */
export type CategoryDetailsResponse = ApiOk<CategoryDetails>;

/** Query of /categories/…/products. The numbers are sent as text. */
export interface CategoryProductQuery extends PageOptions, SortOptions {
  minPrice?: string;
  maxPrice?: string;
  brand?: string[];
  rating?: string;
  inStock?: boolean;
}

export interface ProductFacets {
  brands: { name: string; count: number }[];
  price: { min: number; max: number } | null;
}

export interface CategoryProducts extends ProductList {
  /** The whole category, whatever the filters. */
  facets: ProductFacets;
}

/** GET /categories/:id/products and /categories/slug/:slug/products */
export type CategoryProductsResponse = ApiOk<CategoryProducts>;

// ---------- Admin ----------

/** A row of the admin list: hidden categories too. */
export interface AdminCategory extends Breadcrumb {
  description: string;
  image: string;
  parentId: string | null;
  parentName: string | null;
  /** 1 = main category. */
  level: number;
  displayOrder: number;
  isActive: boolean;
  /** Active, and so is every category above it. */
  visible: boolean;
  seoTitle: string;
  seoDescription: string;
  childCount: number;
  /** Products directly in it, in any status. */
  productCount: number;
  /** Including its sub-categories. */
  totalProductCount: number;
  createdAt?: IsoDate;
  updatedAt?: IsoDate;
}

/** GET /admin/categories */
export type AdminCategoryListResponse = ApiOk<{ categories: AdminCategory[]; maxLevels: number }>;

/** GET /admin/categories/:id */
export type AdminCategoryResponse = ApiOk<{ category: AdminCategory }>;

/** POST /categories */
export interface CreateCategoryRequest {
  name: string;
  /** '' or left out: made from the name. */
  slug?: string;
  description?: string;
  parentId?: string | null;
  isActive?: boolean;
  displayOrder?: number;
  seoTitle?: string;
  seoDescription?: string;
  /** A link to a picture; '' removes it. Uploaded files go next to these fields, in "images". */
  image?: string;
}

/** PUT /categories/:id. Only the fields sent are changed. */
export type UpdateCategoryRequest = Partial<CreateCategoryRequest>;

/** PATCH /categories/:id/status */
export interface UpdateCategoryStatusRequest {
  isActive: boolean;
}

export type SaveCategoryResponse = ApiOk<{
  message: string;
  category: AdminCategory;
  /** Present when Cloudinary failed and the picture was saved on the server instead. */
  storage?: { warning: string };
}>;

/** DELETE /categories/:id */
export type DeleteCategoryResponse = ApiOk<{ message: string; movedProducts: number }>;
