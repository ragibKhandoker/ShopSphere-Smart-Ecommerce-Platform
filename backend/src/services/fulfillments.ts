import type { FulfillmentStatus, OrderStatus, PaymentStatus, Shipment } from '@shopsphere/shared';
import mongoose from 'mongoose';
import Order, { type FulfillmentEvent, type OrderEvent } from '../models/Order.ts';
import Product from '../models/Product.js';
import User from '../models/User.js';
import { releaseCoupon } from './coupons.ts';
import { queueOrderEmails } from './orderNotifications.ts';

// The parts of an order: one for each seller, and one for ShopSphere's own products. Each part moves on
// by itself; the status of the whole order follows from them. Sellers and admins both change parts
// through changeFulfillments(), so the history, the stock, the coupon, the total and the emails always
// follow the same rules (docs/SELLER_ORDERS.md).

type Id = mongoose.Types.ObjectId;

const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------- Making the parts ----------

interface Line {
  product: Id;
  price: number;
  quantity: number;
  seller?: Id | null;
}

interface Event {
  status: FulfillmentStatus;
  at: Date;
  updatedBy?: Id;
  role: 'customer' | 'seller' | 'admin';
  note?: string;
}

/** Lines without a seller are ShopSphere's own. */
const sellerKey = (seller?: Id | string | null) => (seller ? String(seller) : '');

const FIRST_STATUS: Record<OrderStatus, FulfillmentStatus> = {
  placed: 'pending',
  shipped: 'shipped',
  delivered: 'delivered',
  cancelled: 'cancelled',
};

interface NewParts {
  items: Line[];
  discount?: number;
  customer: Id | string;
  shopNames?: Map<string, string>;
  /** For an order that is already further: its history. */
  statusHistory?: { status: OrderStatus; at: Date }[];
  status?: OrderStatus;
  shipment?: Shipment;
}

/** The parts of an order, in the order their first lines have. */
export const newFulfillments = ({ items, discount = 0, customer, shopNames, status = 'placed', statusHistory, shipment }: NewParts) => {
  const groups = new Map<string, { seller?: Id; subtotal: number }>();
  for (const { seller, price, quantity } of items) {
    const group = groups.get(sellerKey(seller)) ?? { ...(seller && { seller }), subtotal: 0 };
    group.subtotal = round2(group.subtotal + price * quantity);
    groups.set(sellerKey(seller), group);
  }

  const itemsTotal = [...groups.values()].reduce((sum, g) => sum + g.subtotal, 0);
  const events = (statusHistory?.length ? statusHistory : [{ status, at: new Date() }]).map(
    (e): Event => ({ status: FIRST_STATUS[e.status], at: e.at, ...(e.status === 'placed' ? { role: 'customer', updatedBy: new mongoose.Types.ObjectId(customer) } : { role: 'admin' }) }),
  );

  // Each part's share of the coupon, in whole taka; the last one takes what rounding left over.
  let left = discount;
  return [...groups].map(([key, group], i) => {
    const share = i === groups.size - 1 ? left : Math.floor((discount * group.subtotal) / (itemsTotal || 1));
    left -= share;
    return {
      ...group,
      shopName: shopNames?.get(key) ?? '',
      status: FIRST_STATUS[status],
      statusHistory: events,
      discount: Math.min(share, group.subtotal),
      ...(shipment && { shipment }),
    };
  });
};

export const shopNamesOf = async (sellers: (Id | undefined | null)[]) => {
  const ids = [...new Set(sellers.filter(Boolean).map(String))];
  if (!ids.length) return new Map<string, string>();
  const users = (await User.find({ _id: { $in: ids } }).select('seller.shopName').lean()) as unknown as { _id: Id; seller?: { shopName?: string } }[];
  return new Map(users.map((u) => [String(u._id), u.seller?.shopName ?? '']));
};

/**
 * Orders from before they had parts: gives them theirs. Runs on startup; does nothing once every order
 * has them, and changes nothing else about an order.
 */
export const addMissingFulfillments = async () => {
  const without = { 'fulfillments.0': { $exists: false }, 'items.0': { $exists: true } };
  let done = 0;
  for (;;) {
    const orders = (await Order.find(without).sort({ _id: 1 }).limit(200).lean()) as unknown as (OrderRecord & { createdAt: Date; discount?: number })[];
    if (!orders.length) return done;
    const shopNames = await shopNamesOf(orders.flatMap((o) => o.items.map((i) => i.seller)));
    const { modifiedCount } = await Order.bulkWrite(
      orders.map((o) => ({
        updateOne: {
          // The status too: it may have changed since it was read.
          filter: { _id: o._id, status: o.status, ...without },
          update: {
            $set: {
              fulfillments: newFulfillments({
                items: o.items,
                discount: o.discount,
                customer: o.user,
                shopNames,
                status: o.status,
                statusHistory: o.statusHistory?.length ? o.statusHistory : [{ status: o.status, at: o.createdAt }],
                shipment: o.shipment,
              }) as never,
            },
          },
          timestamps: false,
        },
      })),
    );
    if (!modifiedCount) return done;
    done += modifiedCount;
  }
};

// ---------- Changing them ----------

export interface FulfillmentRecord {
  _id: Id;
  seller?: Id;
  shopName: string;
  status: FulfillmentStatus;
  statusHistory: Event[];
  subtotal: number;
  discount?: number;
  shipment?: Shipment;
  cancelReason?: string;
}

export interface OrderRecord {
  _id: Id;
  user: Id;
  items: Line[];
  status: OrderStatus;
  statusHistory: { status: OrderStatus; at: Date }[];
  paymentMethod: string;
  paymentStatus: PaymentStatus;
  couponCode?: string;
  cancelledAmount?: number;
  total: number;
  shipment?: Shipment;
  fulfillments: FulfillmentRecord[];
}

const ON_THE_WAY: readonly FulfillmentStatus[] = ['shipped', 'out_for_delivery', 'delivered', 'returned'];
const ARRIVED: readonly FulfillmentStatus[] = ['delivered', 'returned'];

/** The whole order is as far as its slowest part. Cancelled parts don't hold it up. */
export const orderStatusOf = (parts: FulfillmentStatus[]): OrderStatus => {
  const active = parts.filter((s) => s !== 'cancelled');
  if (!active.length) return 'cancelled';
  if (active.every((s) => ARRIVED.includes(s))) return 'delivered';
  return active.every((s) => ON_THE_WAY.includes(s)) ? 'shipped' : 'placed';
};

export interface Change {
  /** The parts to change. */
  parts: FulfillmentRecord[];
  to: FulfillmentStatus;
  by: { id: string; role: 'seller' | 'admin' };
  note?: string;
  /** Why it is cancelled. */
  reason?: string;
  shipment?: Shipment;
  /** An admin acting on the order as a whole: one email about the order, and delivered means the cash arrived. */
  wholeOrder?: boolean;
}

type Refused = { refused: string };
type Result = { orderId: Id } | { problem: 'not_found' } | { problem: 'refused'; message: string };

const MAX_TRIES = 5;
const CHANGED_MEANWHILE = 'This order was just updated by someone else. Please refresh.';

/** Puts cancelled items back on sale. */
export const releaseStock = (items: { product: Id | string; quantity: number }[]) =>
  Promise.all(items.map((i) => Product.updateOne({ _id: i.product }, { $inc: { stock: i.quantity, sold: -i.quantity } })));

/**
 * Changes parts of an order. `decide` gets the order as it is now and says what to change, or why not.
 * Everything about the order is one atomic write that only succeeds while every part still has the status
 * that `decide` saw; otherwise it is asked again. So of two requests at once only one can cancel (and put
 * the stock back), and the status of the whole order is never worked out from old parts.
 */
export const changeFulfillments = async (orderId: string, decide: (order: OrderRecord) => Change | Refused | null): Promise<Result> => {
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    const order = (await Order.findById(orderId).lean()) as unknown as OrderRecord | null;
    const change = order && decide(order);
    if (!order || !change) return { problem: 'not_found' };
    if ('refused' in change) return { problem: 'refused', message: change.refused };

    const { to, by, note, reason, shipment, wholeOrder = false } = change;
    const at = new Date();
    const moved = new Set(change.parts.map((p) => String(p._id)));
    const set: Record<string, unknown> = {};
    const push: Record<string, unknown> = {};
    const unchanged: Record<string, unknown> = { _id: order._id, paymentStatus: order.paymentStatus };

    order.fulfillments.forEach((part, i) => {
      const path = `fulfillments.${i}`;
      unchanged[`${path}.status`] = part.status;
      if (!moved.has(String(part._id))) return;
      set[`${path}.status`] = to;
      push[`${path}.statusHistory`] = { status: to, at, updatedBy: new mongoose.Types.ObjectId(by.id), role: by.role, note: note ?? '' };
      if (shipment) set[`${path}.shipment`] = shipment;
      if (reason) set[`${path}.cancelReason`] = reason;
    });

    const status = orderStatusOf(order.fulfillments.map((p) => (moved.has(String(p._id)) ? to : p.status)));
    if (status !== order.status) {
      set.status = status;
      // The slowest part was cancelled and the rest had arrived: the order was shipped on the way there.
      const skipped = order.status === 'placed' && status === 'delivered';
      push.statusHistory = { $each: [...(skipped ? [{ status: 'shipped', at }] : []), { status, at }] };
    }
    if (wholeOrder && shipment) set.shipment = shipment;

    // The customer doesn't pay for what won't come. An order that is cancelled altogether keeps its total.
    if (to === 'cancelled' && status !== 'cancelled' && order.paymentStatus === 'pending') {
      const amount = change.parts.reduce((sum, p) => sum + p.subtotal - (p.discount ?? 0), 0);
      set.total = round2(Math.max(0, order.total - amount));
      set.cancelledAmount = round2((order.cancelledAmount ?? 0) + amount);
    }

    const emails: (OrderEvent | FulfillmentEvent)[] =
      wholeOrder && status === to ? [status] : change.parts.map((p): FulfillmentEvent => `${to}:${p._id}`);
    if (wholeOrder && status === 'delivered' && to === 'delivered' && order.paymentMethod === 'cod' && order.paymentStatus === 'pending') {
      set.paymentStatus = 'paid';
      set.paidAt = at;
      emails.push('paid');
    }
    push.pendingEmails = { $each: emails };

    const { modifiedCount } = await Order.updateOne(unchanged, { $set: set, $push: push });
    if (!modifiedCount) continue;

    if (to === 'cancelled') {
      const sellers = new Set(change.parts.map((p) => sellerKey(p.seller)));
      await releaseStock(order.items.filter((i) => sellers.has(sellerKey(i.seller))));
      if (status === 'cancelled' && order.couponCode) await releaseCoupon(order.couponCode, order._id);
    }
    void queueOrderEmails(order._id);
    return { orderId: order._id };
  }
  return { problem: 'refused', message: CHANGED_MEANWHILE };
};
