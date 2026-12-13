import type { Product } from '../types/catalog.ts';

/** Why the shop doesn't take orders for a product, whatever its stock; null when it does. The server refuses these at checkout. */
export const notOrderable = (product: Pick<Product, 'availability'>): string | null =>
  product.availability === 'coming_soon' ? 'Coming soon' : product.availability === 'discontinued' ? 'Discontinued' : null;
