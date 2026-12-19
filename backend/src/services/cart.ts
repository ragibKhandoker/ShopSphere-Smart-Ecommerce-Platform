import type { SavedCartItem } from '@shopsphere/shared';
import mongoose from 'mongoose';
import Cart from '../models/Cart.ts';
import Product from '../models/Product.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { currentPrices } from './campaignPricing.ts';

// The cart of a signed-in account, as its browser last sent it (docs/CUSTOMER_ALERTS.md). `userId` always comes
// from the access token. What an order costs never comes from here: checkout reads the products again.

type Id = mongoose.Types.ObjectId;

interface Line {
  productId: Id;
  quantity: number;
  addedAt: Date;
}

const linesOf = async (userId: string) => ((await Cart.findOne({ userId }).select('items').lean())?.items ?? []) as unknown as Line[];

/** The lines with the products as they are now. Deleted products are left out. */
const view = async (lines: Line[]): Promise<BeforeJson<SavedCartItem>[]> => {
  if (!lines.length) return [];
  const products = (await Product.find({ _id: { $in: lines.map((l) => l.productId) } })
    .select('title brand image price stock')
    .lean()) as unknown as { _id: Id; title: string; brand?: string; image?: string; price: number; stock: number }[];
  const byId = new Map(products.map((p) => [String(p._id), p]));
  const prices = await currentPrices(products);
  return lines.flatMap(({ productId, quantity, addedAt }) => {
    const p = byId.get(String(productId));
    if (!p) return [];
    return [{ productId: String(productId), quantity, addedAt, title: p.title, brand: p.brand ?? '', image: p.image ?? '', price: prices.get(String(productId))?.price ?? p.price }];
  });
};

export const readCart = async (userId: string) => view(await linesOf(userId));

/** Replaces the cart. A product that was in it already keeps the day it was added. */
export const saveCart = async (userId: string, items: { productId: string; quantity: number }[]) => {
  const [before, known] = await Promise.all([
    linesOf(userId),
    items.length ? Product.find({ _id: { $in: items.map((i) => i.productId) } }).select('_id').lean() : [],
  ]);
  const exists = new Set(known.map((p) => String(p._id)));
  const added = new Map(before.map((l) => [String(l.productId), l.addedAt]));
  const now = new Date();
  const lines: Line[] = items
    .filter((i) => exists.has(i.productId))
    .map(({ productId, quantity }) => ({ productId: new mongoose.Types.ObjectId(productId), quantity, addedAt: added.get(productId) ?? now }));
  const write = () => Cart.updateOne({ userId }, { $set: { items: lines } }, { upsert: true });
  // The first save from two tabs at once: one insert loses, and then finds the other's.
  await write().catch((err) => {
    if (err?.code !== 11000) throw err;
    return write();
  });
  return view(lines);
};

/** Ordered: they leave the cart at once, not when the browser says so. Never throws. */
export const takeFromCart = (userId: string, productIds: (Id | string)[]) =>
  Cart.updateOne({ userId }, { $pull: { items: { productId: { $in: productIds } } } }).catch((err: Error) =>
    console.error('[cart] ordered products not taken out:', err.message),
  );

/** A product was deleted: take it out of everyone's cart. */
export const forgetInCarts = (productId: Id) => Cart.updateMany({ 'items.productId': productId }, { $pull: { items: { productId } } });
