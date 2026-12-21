import type { InventoryTransaction as Contract, InventoryTransactionQuery } from '@shopsphere/shared';
import mongoose from 'mongoose';
import InventoryTransaction from '../models/InventoryTransaction.ts';
import Order from '../models/Order.ts';
import Product from '../models/Product.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { releaseCampaignUnits } from './campaignPricing.ts';
import { productsChanged } from './productEvents.ts';
import { skipFor } from '../validators/commonValidator.ts';

// Stock that orders take and cancellations give back, and the list of those movements.

type Id = mongoose.Types.ObjectId;

/**
 * Undoes a checkout that failed halfway: there is no order, so nothing to write down. Not a restock: the stock
 * was gone for a moment only. Someone who subscribed in that moment is found by sweepRestocks().
 */
export const releaseStock = (items: { product: Id | string; quantity: number }[]) =>
  Promise.all(items.map((i) => Product.updateOne({ _id: i.product }, { $inc: { stock: i.quantity, sold: -i.quantity } })));

interface Sale {
  _id: Id;
  orderNumber: string;
  items: { product: Id; title: string; seller?: Id; quantity: number; stockAfter: number }[];
}

/** Writes down what a new order took. The order is already saved, so it never fails because of this. */
export const recordSale = async ({ _id, orderNumber, items }: Sale) => {
  try {
    await InventoryTransaction.insertMany(
      items.map(({ product, title, seller, quantity, stockAfter }) => ({
        type: 'STOCK_DEDUCTED',
        reason: 'ORDER_PLACED',
        product,
        title,
        seller,
        order: _id,
        orderNumber,
        quantity,
        previousStock: stockAfter + quantity,
        newStock: stockAfter,
        referenceId: `order:${_id}:${product}`,
        at: new Date(),
      })),
      { ordered: false },
    );
  } catch (err) {
    console.error(`[stock] movements of order ${orderNumber} not written down:`, (err as Error).message);
  }
};

// ---------- Giving back ----------

/** The last refs a product remembers. Far more than can be waiting at the same time. */
const REFS_KEPT = 100;

export interface Restocked {
  back: Id[];
  changed: Id[];
}

/**
 * Puts the items of one cancellation back in stock and writes that down. Which items and how many comes
 * from the order itself, never from a request.
 *
 * Safe to repeat, also at the same moment: the product remembers the cancellation in the same write that
 * adds the stock, so a second try finds nothing to do. Inside a transaction all of it happens together
 * with the cancellation; without one, finishRestocks() completes what a crash left open.
 *
 * Returns the products that got stock back, for productsChanged(), and those of them that were sold out until
 * now, for announceRestock(): both once the transaction is saved.
 */
export const restock = async (orderId: Id, cancellationId: Id, session?: mongoose.ClientSession): Promise<Restocked> => {
  const order = await Order.findOne({ _id: orderId, 'cancellations._id': cancellationId })
    .select('orderNumber user items.product items.campaign cancellations +pendingRestocks')
    .session(session ?? null)
    .lean();
  const cancellation = order?.cancellations.find((c) => c._id.equals(cancellationId));
  if (!order || !cancellation || !order.pendingRestocks?.includes(String(cancellationId))) return { back: [], changed: [] };

  const at = new Date();
  const back: Id[] = [];
  const changed: Id[] = [];
  // One after the other: a transaction can't do two things at once.
  for (const { product, title, seller, quantity } of cancellation.items) {
    const referenceId = `cancel:${cancellationId}:${product}`;
    const before = (await Product.findOneAndUpdate(
      { _id: product, restockRefs: { $ne: referenceId } },
      { $inc: { stock: quantity, sold: -quantity }, $push: { restockRefs: { $each: [referenceId], $slice: -REFS_KEPT } } },
      { returnDocument: 'before', session },
    ).lean()) as { stock: number } | null;
    if (before) changed.push(product);
    if (before && before.stock <= 0 && before.stock + quantity > 0) back.push(product);
    // Units bought at a campaign price go back to the campaign as well, the first time only (docs/CAMPAIGNS.md).
    const bought = order.items.find((i) => i.product.equals(product))?.campaign;
    if (before && bought) await releaseCampaignUnits(order.user, [{ campaignProduct: bought.campaignProduct, quantity }], session);
    // Nothing found: done in an earlier try, or the product was deleted. Then there is no stock to write down.
    if (!before && !(await Product.exists({ _id: product }).session(session ?? null))) continue;
    await InventoryTransaction.updateOne(
      { referenceId },
      {
        $setOnInsert: {
          type: 'STOCK_RESTORED',
          reason: 'ORDER_CANCELLED',
          product,
          title,
          ...(seller && { seller }),
          order: order._id,
          orderNumber: order.orderNumber,
          cancellation: cancellationId,
          quantity,
          previousStock: before?.stock ?? null,
          newStock: before ? before.stock + quantity : null,
          at,
        },
      },
      { upsert: true, session },
    );
  }
  await Order.updateOne(
    { _id: orderId, 'cancellations._id': cancellationId },
    { $set: { 'cancellations.$.stockRestoredAt': at }, $pull: { pendingRestocks: String(cancellationId) } },
    { session, timestamps: false },
  );
  return { back, changed };
};

/**
 * Puts the items of a completed return back in stock, as restock() does for a cancellation. Units bought at a
 * campaign price stay sold in the campaign: the sale happened.
 */
export const restockReturn = async (orderId: Id, returnId: Id, session?: mongoose.ClientSession): Promise<Restocked> => {
  const ref = `return:${returnId}`;
  const order = await Order.findOne({ _id: orderId, 'returns._id': returnId })
    .select('orderNumber returns +pendingRestocks')
    .session(session ?? null)
    .lean();
  const ret = order?.returns.find((r) => r._id.equals(returnId));
  if (!order || !ret || !order.pendingRestocks?.includes(ref)) return { back: [], changed: [] };

  const at = new Date();
  const back: Id[] = [];
  const changed: Id[] = [];
  for (const { product, title, seller, quantity } of ret.items) {
    const referenceId = `${ref}:${product}`;
    const before = (await Product.findOneAndUpdate(
      { _id: product, restockRefs: { $ne: referenceId } },
      { $inc: { stock: quantity, sold: -quantity }, $push: { restockRefs: { $each: [referenceId], $slice: -REFS_KEPT } } },
      { returnDocument: 'before', session },
    ).lean()) as { stock: number } | null;
    if (before) changed.push(product);
    if (before && before.stock <= 0 && before.stock + quantity > 0) back.push(product);
    if (!before && !(await Product.exists({ _id: product }).session(session ?? null))) continue;
    await InventoryTransaction.updateOne(
      { referenceId },
      {
        $setOnInsert: {
          type: 'STOCK_RESTORED',
          reason: 'ORDER_RETURNED',
          product,
          title,
          ...(seller && { seller }),
          order: order._id,
          orderNumber: order.orderNumber,
          return: returnId,
          quantity,
          previousStock: before?.stock ?? null,
          newStock: before ? before.stock + quantity : null,
          at,
        },
      },
      { upsert: true, session },
    );
  }
  await Order.updateOne(
    { _id: orderId, 'returns._id': returnId },
    { $set: { 'returns.$.stockRestoredAt': at }, $pull: { pendingRestocks: ref } },
    { session, timestamps: false },
  );
  return { back, changed };
};

/** Cancellations and returns whose stock was never given back because the server stopped in between (only without transactions). */
export const finishRestocks = async () => {
  const orders = await Order.find({ 'pendingRestocks.0': { $exists: true } }).select('+pendingRestocks').limit(50).lean();
  for (const { _id, pendingRestocks } of orders) {
    for (const id of pendingRestocks ?? []) {
      const { changed } = id.startsWith('return:')
        ? await restockReturn(_id, new mongoose.Types.ObjectId(id.slice('return:'.length)))
        : await restock(_id, new mongoose.Types.ObjectId(id));
      void productsChanged(changed);
    }
  }
};

// ---------- The list ----------

/** Text that is searched for, as it is. */
export const containing = (text: string) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');

/** Newest first. With `seller` only the movements of their products. */
export const listInventoryTransactions = async (
  { type, search, page, limit }: Required<InventoryTransactionQuery>,
  seller?: Id,
) => {
  const filter = {
    ...(seller && { seller }),
    ...(type !== 'all' && { type }),
    ...(search && { $or: [{ title: containing(search) }, { orderNumber: containing(search.replace(/^#/, '')) }] }),
  };
  const [rows, total] = await Promise.all([
    InventoryTransaction.find(filter).sort({ at: -1, _id: -1 }).skip(skipFor({ page, limit })).limit(limit).lean(),
    InventoryTransaction.countDocuments(filter),
  ]);
  const transactions = rows.map(
    (t): BeforeJson<Contract> => ({
      id: String(t._id),
      type: t.type,
      reason: t.reason,
      product: String(t.product),
      title: t.title,
      order: String(t.order),
      orderNumber: t.orderNumber,
      quantity: t.quantity,
      previousStock: t.previousStock ?? null,
      newStock: t.newStock ?? null,
      at: t.at,
    }),
  );
  return { transactions, total, page, pages: Math.max(1, Math.ceil(total / limit)) };
};
