// Admin product management (/api/admin/products and /api/products with photo uploads).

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

export interface AdminProduct {
  id: string;
  title: string;
  slug?: string;
  brand: string;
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
  image?: string;
  images: ProductImage[];
  isFeatured: boolean;
  isFlashSale: boolean;
  isBestSeller: boolean;
  isNewArrival: boolean;
  status: ProductStatus;
  visibility: ProductVisibility;
  availability: ProductAvailability;
  isActive: boolean;
  seller: { shopName: string } | null;
  createdAt: string;
  updatedAt: string;
}

export type AdminProductCounts = Record<'all' | ProductStatus, number>;

export interface AdminProductQuery {
  status?: 'all' | ProductStatus;
  stock?: 'all' | StockStatus;
  category?: string;
  search?: string;
  sort?: string;
  page?: number;
  limit?: number;
}

/** One photo's place in the final gallery: an existing photo (by id) or the n-th new file. */
export type ImageLayoutEntry = { id: string; primary?: boolean } | { file: number; primary?: boolean };

/** The fields the admin form sends (as JSON in the "data" part). */
export interface AdminProductPayload {
  title: string;
  shortDescription: string;
  description: string;
  sku: string;
  brand: string;
  category: string;
  subcategory: string;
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
  isBestSeller: boolean;
  isNewArrival: boolean;
  status: ProductStatus;
  visibility: ProductVisibility;
  imageLayout: ImageLayoutEntry[];
}

export interface SaveProductResult {
  success: boolean;
  message: string;
  data: { product: AdminProduct };
  /** Present when Cloudinary failed and photos were saved on the server instead. */
  storage?: { fallback: number; warning: string };
}
