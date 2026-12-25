import type { CartItem } from '../types/catalog.ts';

/** Most of one product in an order, and most different products (backend models/Order.ts). */
export const MAX_ITEM_QTY = 10;
export const MAX_ORDER_ITEMS = 20;

/** The most of a product that can be in the cart. Its stock is left out while it isn't known. */
export const mostOf = (stock?: number) => Math.min(MAX_ITEM_QTY, Math.max(0, stock ?? MAX_ITEM_QTY));

/** Why no more of it can be added. */
export const limitReason = (stock?: number) => {
  if (stock !== undefined && stock <= 0) return 'It’s out of stock right now.';
  return stock !== undefined && stock <= MAX_ITEM_QTY ? `We only have ${stock} in stock.` : `You can order up to ${MAX_ITEM_QTY} of each product.`;
};

const text = (value: unknown) => (typeof value === 'string' ? value : '');
const isAmount = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/**
 * The cart as the browser kept it, without what can't be a cart line: the storage may hold an older version's data, or
 * something changed by hand. One bad line would otherwise break the page, or the price check of all the others.
 */
export const cartFrom = (stored: unknown): CartItem[] => {
  if (!Array.isArray(stored)) return [];
  const seen = new Set<string>();
  return stored.flatMap((line: Partial<Record<keyof CartItem, unknown>> | null) => {
    const id = text(line?.id);
    if (!line || !/^[a-f\d]{24}$/i.test(id) || seen.has(id) || !isAmount(line.price) || !isAmount(line.qty) || line.qty < 1) return [];
    seen.add(id);
    return [
      {
        id,
        title: text(line.title),
        brand: text(line.brand),
        image: text(line.image),
        price: line.price,
        qty: Math.min(999, Math.floor(line.qty)),
        // Lines from before `addedAt` was kept count from now.
        addedAt: text(line.addedAt) || new Date().toISOString(),
        ...(isAmount(line.stock) && { stock: line.stock }),
      },
    ];
  });
};
