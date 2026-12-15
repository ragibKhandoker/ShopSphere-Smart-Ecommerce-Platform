import type mongoose from 'mongoose';
import Product, { DEFAULT_LOW_STOCK } from '../models/Product.js';
import { stockNotice } from '../views/notifications/index.ts';
import { notify } from './notifications.ts';

type Id = mongoose.Types.ObjectId;

interface Sold {
  product: Id;
  title: string;
  seller?: Id;
  quantity: number;
  stockAfter: number;
}

/**
 * Tells sellers when a new order sold out a product, or brought it down to its low stock limit. Only the
 * order that crosses the limit does so, not every one after it. The order is already saved: never throws.
 */
export const reportLowStock = async (orderId: Id, items: Sold[]) => {
  try {
    const sellers = items.filter((i) => i.seller);
    if (!sellers.length) return;
    const products = (await Product.find({ _id: { $in: sellers.map((i) => i.product) } }).select('lowStockThreshold').lean()) as unknown as {
      _id: Id;
      lowStockThreshold?: number;
    }[];
    const limits = new Map(products.map((p) => [String(p._id), p.lowStockThreshold ?? DEFAULT_LOW_STOCK]));
    for (const { product, title, seller, quantity, stockAfter } of sellers) {
      const limit = limits.get(String(product)) ?? DEFAULT_LOW_STOCK;
      const crossed = stockAfter <= limit && stockAfter + quantity > limit;
      if (stockAfter === 0 || crossed) await notify(seller, `stock:${product}:${orderId}`, stockNotice({ id: String(product), title }, stockAfter));
    }
  } catch (err) {
    console.error('[stock] low stock not reported:', (err as Error).message);
  }
};
