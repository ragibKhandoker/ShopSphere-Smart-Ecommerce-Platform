// Shapes of the catalogue data returned by the API.

export interface Category {
  id: string;
  slug: string;
  name: string;
  /** URL path with its parents: "electronics/mobiles". */
  path: string;
  description: string;
  /** '' when it has no picture. */
  image: string;
  parentId: string | null;
  /** 1 = main category. */
  level: number;
  /** Products in it and its sub-categories. */
  productCount: number;
}

export interface Product {
  id: string;
  title: string;
  brand: string;
  /** Slug of the category it is in. */
  category: string;
  /** Product page: that category and the ones above it, main category first. */
  categoryPath?: { id: string; name: string; slug: string; path: string }[];
  description?: string;
  highlights?: string[];
  price: number;
  oldPrice?: number;
  discount: number;
  rating: number;
  reviews: number;
  stock: number;
  /** Only 'available' products can be ordered (missing on older products: available). */
  availability?: 'available' | 'coming_soon' | 'discontinued';
  sold: number;
  image: string;
  isFlashSale?: boolean;
  isBestSeller?: boolean;
  isNewArrival?: boolean;
  /** Product page: the shop selling it (null = ShopSphere's own). Lists send just the seller's id. */
  seller?: { shopName: string; slug: string } | string | null;
}

// What the cart keeps for each line (a snapshot, so the cart still works offline).
export interface CartItem {
  id: string;
  title: string;
  brand: string;
  price: number;
  image: string;
  qty: number;
}
