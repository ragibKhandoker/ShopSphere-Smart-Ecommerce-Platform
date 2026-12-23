import type { DeliveryFailureReason, FulfillmentStatus, OrderStatus, PaymentStatus, Shipment } from '@shopsphere/shared';
import mongoose from 'mongoose';
import Order, { type CancellationDoc, type CancelRequestRecord, type FulfillmentEvent, type OrderEvent, type ReturnDoc } from '../models/Order.ts';
import User from '../models/User.js';
import { queueOrderEmails } from './orderNotifications.ts';

// The parts of an order: one for each seller, and one for ShopSphere's own products. Each part moves on
// by itself; the status of the whole order follows from them. Sellers and admins both move parts along
// through changeFulfillments(), so the history and the emails always follow the same rules
// (docs/SELLER_ORDERS.md). Cancelling is in cancellations.ts.

type Id = mongoose.Types.ObjectId;

const round2 = (n: number) => Math.round(n * 100) / 100;

// ---------- Making the parts ----------

interface Line {
  product: Id;
  price: number;
  quantity: number;
  seller?: Id | null;
  /** The coupon takes nothing off it. */
  fullPrice?: boolean;
}

interface Event {
  status: FulfillmentStatus;
  at: Date;
  updatedBy?: Id;
  role: 'customer' | 'seller' | 'admin';
  note?: string;
}

/** Lines without a seller are ShopSphere's own. */
export const sellerKey = (seller?: Id | string | null) => (seller ? String(seller) : '');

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
  /** The commission rate of each seller's part, by seller id (services/commission.ts). New orders only. */
  commissionRates?: Map<string, number>;
  /** For an order that is already further: its history. */
  statusHistory?: { status: OrderStatus; at: Date }[];
  status?: OrderStatus;
  shipment?: Shipment;
}

/** The parts of an order, in the order their first lines have. */
export const newFulfillments = ({ items, discount = 0, customer, shopNames, commissionRates, status = 'placed', statusHistory, shipment }: NewParts) => {
  const groups = new Map<string, { seller?: Id; subtotal: number; reduced: number }>();
  for (const { seller, price, quantity, fullPrice } of items) {
    const group = groups.get(sellerKey(seller)) ?? { ...(seller && { seller }), subtotal: 0, reduced: 0 };
    group.subtotal = round2(group.subtotal + price * quantity);
    if (!fullPrice) group.reduced = round2(group.reduced + price * quantity);
    groups.set(sellerKey(seller), group);
  }

  const sharing = [...groups.values()].filter((g) => g.reduced > 0);
  const reducedTotal = sharing.reduce((sum, g) => sum + g.reduced, 0);
  const events = (statusHistory?.length ? statusHistory : [{ status, at: new Date() }]).map(
    (e): Event => ({ status: FIRST_STATUS[e.status], at: e.at, ...(e.status === 'placed' ? { role: 'customer', updatedBy: new mongoose.Types.ObjectId(customer) } : { role: 'admin' }) }),
  );

  // Each part's share of the coupon, in whole taka; the last one takes what rounding left over.
  let left = discount;
  return [...groups].map(([key, { reduced, ...group }]) => {
    const isLast = sharing.at(-1) === groups.get(key);
    const share = isLast ? left : Math.floor((discount * reduced) / (reducedTotal || 1));
    left -= share;
    return {
      ...group,
      shopName: shopNames?.get(key) ?? '',
      status: FIRST_STATUS[status],
      statusHistory: events,
      discount: Math.min(share, group.subtotal),
      ...(group.seller && commissionRates?.has(key) && { commissionRate: commissionRates.get(key) }),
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
  cancelRequest?: CancelRequestRecord;
}

export interface OrderRecord {
  _id: Id;
  user: Id;
  items: (Line & { title: string; image?: string; cancelledQuantity?: number; returnedQuantity?: number })[];
  status: OrderStatus;
  statusHistory: { status: OrderStatus; at: Date }[];
  paymentMethod: string;
  paymentStatus: PaymentStatus;
  couponCode?: string;
  cancelledAmount?: number;
  refundAmount?: number;
  total: number;
  shipment?: Shipment;
  fulfillments: FulfillmentRecord[];
  cancellations?: CancellationDoc[];
  returns?: ReturnDoc[];
  revision?: number;
  codVerification?: { state?: string; hold?: boolean };
}

const ON_THE_WAY: readonly FulfillmentStatus[] = ['shipped', 'out_for_delivery', 'delivery_failed', 'delivered', 'returned'];
const ARRIVED: readonly FulfillmentStatus[] = ['delivered', 'returned'];

/** The whole order is as far as its slowest part. Cancelled parts don't hold it up. */
export const orderStatusOf = (parts: FulfillmentStatus[]): OrderStatus => {
  const active = parts.filter((s) => s !== 'cancelled');
  if (!active.length) return 'cancelled';
  if (active.every((s) => ARRIVED.includes(s))) return 'delivered';
  return active.every((s) => ON_THE_WAY.includes(s)) ? 'shipped' : 'placed';
};

/** A parcel can fail to arrive and go out again: each time is an event, and so an email, of its own. */
const eventFor = (part: FulfillmentRecord, to: FulfillmentStatus): FulfillmentEvent => {
  const earlier = part.statusHistory.filter((e) => e.status === to).length;
  return `${to}:${part._id}${earlier ? `:${earlier + 1}` : ''}`;
};

export interface Change {
  /** The parts to change. */
  parts: FulfillmentRecord[];
  to: Exclude<FulfillmentStatus, 'cancelled'>;
  by: { id: string; role: 'seller' | 'admin' };
  note?: string;
  /** delivery_failed: why (docs/COD_RISK.md). */
  failureReason?: DeliveryFailureReason;
  shipment?: Shipment;
  /** An admin acting on the order as a whole: one email about the order, and delivered means the cash arrived. */
  wholeOrder?: boolean;
}

type Refused = { refused: string };
type Result = { orderId: Id } | { problem: 'not_found' } | { problem: 'refused'; message: string };

export const MAX_TRIES = 5;
export const COD_HOLD_MESSAGE = 'This cash on delivery order is waiting for verification. It can be prepared once it is approved.';
export const CHANGED_MEANWHILE = 'This order was just updated by someone else. Please refresh.';

/** Finds the order only while it still is what it was when it was read. */
export const asItWas = (order: OrderRecord): Record<string, unknown> => ({
  _id: order._id,
  revision: order.revision ?? null,
  paymentStatus: order.paymentStatus,
  ...Object.fromEntries(order.fulfillments.map((part, i) => [`fulfillments.${i}.status`, part.status])),
});

/** What to add to the history of the whole order. */
export const stepsTo = (from: OrderStatus, to: OrderStatus, at: Date) => {
  // The slowest part was cancelled and the rest had arrived: the order was shipped on the way there.
  const skipped = from === 'placed' && to === 'delivered';
  return [...(skipped ? [{ status: 'shipped' as const, at }] : []), { status: to, at }];
};

/**
 * Moves parts of an order along. `decide` gets the order as it is now and says what to change, or why not.
 * Everything about the order is one atomic write that only succeeds while every part still has the status
 * that `decide` saw; otherwise it is asked again. So a part that was just cancelled can't be shipped, and
 * the status of the whole order is never worked out from old parts.
 */
export const changeFulfillments = async (orderId: string, decide: (order: OrderRecord) => Change | Refused | null): Promise<Result> => {
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    const order = (await Order.findById(orderId).lean()) as unknown as OrderRecord | null;
    const change = order && decide(order);
    if (!order || !change) return { problem: 'not_found' };
    if ('refused' in change) return { problem: 'refused', message: change.refused };

    const { to, by, note, failureReason, shipment, wholeOrder = false } = change;
    if (change.parts.some((p) => p.cancelRequest?.status === 'open')) {
      return { problem: 'refused', message: 'The customer asked to cancel this. Please accept or decline that first.' };
    }
    // A cash on delivery check is open (docs/COD_RISK.md): nothing is prepared or sent until it is settled.
    if (order.codVerification?.hold) {
      return { problem: 'refused', message: COD_HOLD_MESSAGE };
    }
    const at = new Date();
    const moved = new Set(change.parts.map((p) => String(p._id)));
    const set: Record<string, unknown> = {};
    const push: Record<string, unknown> = {};

    order.fulfillments.forEach((part, i) => {
      const path = `fulfillments.${i}`;
      if (!moved.has(String(part._id))) return;
      set[`${path}.status`] = to;
      push[`${path}.statusHistory`] = {
        status: to,
        at,
        updatedBy: new mongoose.Types.ObjectId(by.id),
        role: by.role,
        note: note ?? '',
        ...(to === 'delivery_failed' && { failureReason: failureReason ?? 'OTHER' }),
      };
      if (shipment) set[`${path}.shipment`] = shipment;
    });

    const status = orderStatusOf(order.fulfillments.map((p) => (moved.has(String(p._id)) ? to : p.status)));
    if (status !== order.status) {
      set.status = status;
      push.statusHistory = { $each: stepsTo(order.status, status, at) };
    }
    if (shipment && (wholeOrder || order.fulfillments.length === 1)) set.shipment = shipment;

    const emails: (OrderEvent | FulfillmentEvent)[] =
      wholeOrder && status === to ? [status] : change.parts.map((p) => eventFor(p, to));
    if (wholeOrder && status === 'delivered' && to === 'delivered' && order.paymentMethod === 'cod' && order.paymentStatus === 'pending') {
      set.paymentStatus = 'paid';
      set.paidAt = at;
      emails.push('paid');
    }
    push.pendingEmails = { $each: emails };

    const { modifiedCount } = await Order.updateOne(asItWas(order), { $set: set, $push: push, $inc: { revision: 1 } });
    if (!modifiedCount) continue;

    void queueOrderEmails(order._id);
    return { orderId: order._id };
  }
  return { problem: 'refused', message: CHANGED_MEANWHILE };
};
