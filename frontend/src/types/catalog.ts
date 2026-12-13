// The catalogue: from the API contract (shared/src/product.ts and category.ts), plus the cart, which lives in the browser.
export type { Category, Product, SearchSuggestion } from '@shopsphere/shared';

// What the cart keeps for each line (a snapshot, so the cart still works offline).
export interface CartItem {
  id: string;
  title: string;
  brand: string;
  price: number;
  image: string;
  qty: number;
}
