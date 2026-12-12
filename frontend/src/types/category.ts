// Shapes of the category API (backend/src/controllers/categoryController.ts).
import type { Category, Product } from './catalog.ts';

/** A category with its sub-categories (GET /api/categories/tree). */
export interface CategoryNode extends Category {
  children: CategoryNode[];
}

export interface Breadcrumb {
  id: string;
  name: string;
  slug: string;
  path: string;
}

/** GET /api/categories/slug/:slug */
export interface CategoryDetails {
  category: Category & { seoTitle: string; seoDescription: string };
  breadcrumbs: Breadcrumb[];
  children: Category[];
}

export interface CategoryProductQuery {
  page?: number;
  limit?: number;
  minPrice?: string;
  maxPrice?: string;
  brand?: string[];
  rating?: string;
  inStock?: boolean;
  sortBy?: string;
  sortOrder?: string;
}

/** GET /api/categories/slug/:slug/products */
export interface CategoryProducts {
  products: Product[];
  total: number;
  page: number;
  pages: number;
  limit: number;
  /** The whole category, whatever the filters. */
  facets: { brands: { name: string; count: number }[]; price: { min: number; max: number } | null };
}

/** A row of the admin list (GET /api/admin/categories): hidden categories too. */
export interface AdminCategory {
  id: string;
  name: string;
  slug: string;
  path: string;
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
  createdAt: string;
  updatedAt: string;
}

export interface CategoryPayload {
  name: string;
  slug?: string;
  description: string;
  parentId: string | null;
  isActive: boolean;
  displayOrder: number;
  seoTitle: string;
  seoDescription: string;
  /** '' removes the picture. */
  image?: '';
}

export interface SaveCategoryResult {
  message: string;
  category: AdminCategory;
  storage?: { warning: string };
}
