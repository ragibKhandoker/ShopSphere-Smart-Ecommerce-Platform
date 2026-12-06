// Shapes of the catalogue data returned by the API.

export interface Category {
  slug: string;
  name: string;
  image: string;
  order?: number;
  productCount: number;
}

export interface Product {
  id: string;
  title: string;
  brand: string;
  category: string;
  description?: string;
  highlights?: string[];
  price: number;
  oldPrice?: number;
  discount: number;
  rating: number;
  reviews: number;
  stock: number;
  sold: number;
  image: string;
  isFlashSale?: boolean;
  isBestSeller?: boolean;
  isNewArrival?: boolean;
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
