import type {
  FulfillmentStatus,
  PaymentMethod,
  PaymentStatus,
  SellerCancellation,
  SellerOrder,
  SellerOrderCounts,
  SellerOrderDetails,
  SellerOrderEvent,
  SellerOrderNote,
  SellerOrderStats,
  UpdateSellerOrderRequest,
} from '@shopsphere/shared';
import mongoose from 'mongoose';
import Order, { publicCancellation, publicCancelRequest, publicReturn, SELLER_CAN_CANCEL, SELLER_NEXT, unitsLeft, type CancellationDoc, type ReturnDoc } from '../models/Order.ts';
import Product from '../models/Product.js';
import User from '../models/User.js';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { OBJECT_ID_RE, skipFor } from '../validators/commonValidator.ts';
import type { SellerNoteFilters, SellerOrderFilters } from '../validators/sellerValidator.ts';
import { betweenDays, DAY_MS, today } from '../utils/days.ts';
import { changeFulfillments, type FulfillmentRecord } from './fulfillments.ts';
import { containing } from './inventory.ts';

// The orders of one seller: only the lines they sold and their own part's status and history. What other
// sellers sold in the same order never leaves this file, nor does the order's total.

type Id = mongoose.Types.ObjectId;

/** Still something to do for the seller or the courier. */
export const OPEN_STATUSES: readonly FulfillmentStatus[] = ['pending', 'confirmed', 'processing', 'packed', 'shipped', 'out_for_delivery', 'delivery_failed'];
/** Not sold after all. */
const UNDONE: readonly FulfillmentStatus[] = ['cancelled', 'returned'];

const round2 = (n: number) => Math.round(n * 100) / 100;

interface OrderDoc {
  _id: Id;
  orderNumber: string;
  createdAt: Date;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  paidAt?: Date;
  user?: { name?: string; avatar?: string; email?: string } | null;
  shippingAddress: { fullName: string; phone: string; street: string; city: string; state: string; postalCode: string; country: string };
  items: { product: Id; title: string; image: string; price: number; quantity: number; cancelledQuantity?: number; returnedQuantity?: number; seller?: Id }[];
  fulfillments: FulfillmentRecord[];
  cancellations?: CancellationDoc[];
  returns?: ReturnDoc[];
  sellerNote?: string | null;
  codVerification?: { hold?: boolean };
}

// ---------- What a seller sees ----------

/** Cancelled after it was paid, so there is money to give back. */
const wasRefunded = (order: OrderDoc, me: Id) => order.cancellations?.some((c) => c.refund && c.items.some((i) => i.seller?.equals(me)));

/** A part that was cancelled before the money came was never paid for, even when the rest of the order was. */
const paymentOf = (order: OrderDoc, part: FulfillmentRecord, me: Id): PaymentStatus =>
  part.status === 'cancelled' && order.paymentStatus === 'paid' && !wasRefunded(order, me) ? 'pending' : order.paymentStatus;

const partOf = (order: { fulfillments: FulfillmentRecord[] }, me: Id) => order.fulfillments.find((f) => f.seller?.equals(me));

const sellerOrder = (order: OrderDoc, part: FulfillmentRecord, me: Id): BeforeJson<SellerOrder> => ({
  id: String(order._id),
  orderNumber: order.orderNumber,
  createdAt: order.createdAt,
  status: part.status,
  statusAt: part.statusHistory.at(-1)?.at ?? order.createdAt,
  nextStatuses: part.cancelRequest?.status === 'open' || order.codVerification?.hold ? [] : SELLER_NEXT[part.status],
  canCancel: SELLER_CAN_CANCEL.includes(part.status),
  cancelRequested: part.cancelRequest?.status === 'open',
  codHold: Boolean(order.codVerification?.hold),
  paymentMethod: order.paymentMethod,
  paymentStatus: paymentOf(order, part, me),
  customerName: order.user?.name ?? 'Deleted account',
  customerAvatar: order.user?.avatar ?? '',
  // For questions about the order, so only as long as there is something to deliver.
  customerEmail: (OPEN_STATUSES.includes(part.status) && order.user?.email) || null,
  city: order.shippingAddress?.city ?? '',
  hasNote: Boolean(order.sellerNote),
  items: order.items
    .filter((i) => i.seller?.equals(me))
    .map((i) => ({
      productId: String(i.product),
      title: i.title,
      image: i.image ?? '',
      price: i.price,
      quantity: i.quantity,
      cancelledQuantity: part.status === 'cancelled' ? i.quantity : (i.cancelledQuantity ?? 0),
      returnedQuantity: i.returnedQuantity ?? 0,
    })),
  subtotal: part.subtotal,
});

const historyOf = (part: FulfillmentRecord): BeforeJson<SellerOrderEvent>[] =>
  part.statusHistory.map((e, i) => ({
    from: part.statusHistory[i - 1]?.status ?? null,
    status: e.status,
    at: e.at,
    by: e.role,
    note: e.note ?? '',
  }));

/** Their own items of every cancellation. Nothing that would tell about the other sellers of the order. */
const cancellationsOf = (order: OrderDoc, me: Id): BeforeJson<SellerCancellation>[] =>
  (order.cancellations ?? []).flatMap((c) => {
    const items = c.items.filter((i) => i.seller?.equals(me));
    if (!items.length) return [];
    const { type: _type, orderStatus: _orderStatus, refund, ...rest } = publicCancellation({ ...c, items });
    return [{ ...rest, amount: round2(items.reduce((sum, i) => sum + i.price * i.quantity, 0)), refundStatus: refund?.status ?? null }];
  });

const sellerOrderDetails = async (order: OrderDoc, part: FulfillmentRecord, me: Id): Promise<BeforeJson<SellerOrderDetails>> => {
  const base = sellerOrder(order, part, me);
  const products = (await Product.find({ _id: { $in: base.items.map((i) => i.productId) }, seller: me })
    .select('sku')
    .lean()) as { _id: unknown; sku?: string }[];
  const skus = new Map(products.map((p) => [String(p._id), p.sku ?? '']));
  const { fullName, city, state, country, street, postalCode, phone } = order.shippingAddress;
  const cancelled = part.statusHistory.find((e) => e.status === 'cancelled');
  return {
    ...base,
    customerNote: order.sellerNote || null,
    items: base.items.map((i) => ({ ...i, sku: skus.get(i.productId) ?? '' })),
    // Where someone lives and their number are for delivering the parcel, not for afterwards.
    deliverTo: { fullName, city, state, country, ...(OPEN_STATUSES.includes(part.status) && { street, postalCode, phone }) },
    paidAt: (base.paymentStatus === 'paid' && order.paidAt) || null,
    shipment: part.shipment ?? null,
    cancellation: cancelled ? { reason: part.cancelReason ?? '', by: cancelled.role, at: cancelled.at } : null,
    cancellations: cancellationsOf(order, me),
    cancelRequest: part.cancelRequest ? publicCancelRequest(part.cancelRequest) : null,
    // Only their own package's returns; what ShopSphere sends back is shown as a status only.
    returns: (order.returns ?? [])
      .filter((r) => r.fulfillment.equals(part._id))
      .map((r) => {
        const { refund, ...rest } = publicReturn(r, part.shopName);
        return { ...rest, refundStatus: refund?.status ?? null };
      }),
    history: historyOf(part),
  };
};

const CUSTOMER = { path: 'user', select: 'name avatar email' };

const loadOrder = async (me: Id, orderId: string) => {
  const order = (await Order.findOne({ _id: orderId, 'fulfillments.seller': me })
    .populate(CUSTOMER)
    .lean()) as unknown as OrderDoc | null;
  const part = order && partOf(order, me);
  return order && part ? { order, part } : null;
};

/** null when the order doesn't exist or has nothing of this seller. */
export const findSellerOrder = async (me: Id, orderId: string) => {
  const found = await loadOrder(me, orderId);
  return found && sellerOrderDetails(found.order, found.part, me);
};

export const sellerOrderHistory = async (me: Id, orderId: string) => {
  const found = await loadOrder(me, orderId);
  return found && historyOf(found.part);
};

// ---------- The list ----------

const createdFilter = ({ range, from, to }: Pick<SellerOrderFilters, 'range' | 'from' | 'to'>) => {
  if (range === 'today') return { $gte: new Date(today()) };
  if (range === '7d') return { $gte: new Date(today() - 6 * DAY_MS) };
  if (range === '30d') return { $gte: new Date(today() - 29 * DAY_MS) };
  return range === 'custom' ? betweenDays(from, to) : null;
};

type Condition = Record<string, unknown>;

/** Agrees with what the list shows (paymentOf): a part that was cancelled before the money came is never "paid". */
const paymentFilter = (me: Id, payment: SellerOrderFilters['payment']): Condition[] => {
  const refund = { 'items.seller': me, refund: { $exists: true } };
  const mine = (status: object) => ({ fulfillments: { $elemMatch: { seller: me, status } } });
  switch (payment) {
    case 'paid':
      return [{ paymentStatus: 'paid', $or: [mine({ $ne: 'cancelled' }), { cancellations: { $elemMatch: refund } }] }];
    case 'unpaid':
      return [{ $or: [{ paymentStatus: { $in: ['pending', 'failed'] } }, { paymentStatus: 'paid', ...mine({ $eq: 'cancelled' }), cancellations: { $not: { $elemMatch: refund } } }] }];
    case 'pending':
      return [{ paymentStatus: 'pending' }, mine({ $nin: UNDONE })];
    case 'failed':
    case 'refunded':
      return [{ paymentStatus: payment }];
    default:
      return [];
  }
};

/** Order number (or id), the customer's name, and the titles of this seller's own lines. */
const searchFilter = async (me: Id, search: string): Promise<Condition> => {
  const text = containing(search);
  const myCustomers = await Order.distinct('user', { 'items.seller': me });
  const named = await User.find({ _id: { $in: myCustomers }, name: text }).select('_id').lean();
  return {
    $or: [
      { orderNumber: containing(search.replace(/^#/, '')) },
      ...(OBJECT_ID_RE.test(search) ? [{ _id: new mongoose.Types.ObjectId(search) }] : []),
      { user: { $in: named.map((u) => u._id) } },
      { 'shippingAddress.fullName': text },
      { items: { $elemMatch: { seller: me, title: text } } },
    ],
  };
};

const SORTS: Record<SellerOrderFilters['sort'], Record<string, 1 | -1>> = {
  newest: { createdAt: -1, _id: -1 },
  oldest: { createdAt: 1, _id: 1 },
  value_high: { value: -1, createdAt: -1, _id: -1 },
  value_low: { value: 1, createdAt: -1, _id: -1 },
};

/** This seller's part of an order, in an aggregation. */
const myPart = (me: Id) => ({ $first: { $filter: { input: '$fulfillments', cond: { $eq: ['$$this.seller', me] } } } });

const countsOf = (rows: { _id: FulfillmentStatus; orders: number }[]): SellerOrderCounts =>
  Object.fromEntries(rows.map((r) => [r._id, r.orders]));

const present = (docs: unknown[], me: Id) =>
  (docs as OrderDoc[]).flatMap((order) => {
    const part = partOf(order, me);
    return part ? [sellerOrder(order, part, me)] : [];
  });

export const listSellerOrders = async (me: Id, filters: SellerOrderFilters) => {
  const { status, payment, search, sort, page, limit } = filters;
  const created = createdFilter(filters);
  const match: Condition = {
    $and: [
      { 'items.seller': me, fulfillments: { $elemMatch: { seller: me, ...(status !== 'all' && { status }) } } },
      ...(created ? [{ createdAt: created }] : []),
      ...paymentFilter(me, payment),
      ...(search ? [await searchFilter(me, search)] : []),
    ],
  };
  const byValue = sort === 'value_high' || sort === 'value_low';
  const [docs, total, counts] = await Promise.all([
    Order.aggregate([
      { $match: match },
      ...(byValue ? [{ $set: { value: { $let: { vars: { part: myPart(me) }, in: '$$part.subtotal' } } } }] : []),
      { $sort: SORTS[sort] },
      { $skip: skipFor({ page, limit }) },
      { $limit: limit },
    ]),
    Order.countDocuments(match),
    Order.aggregate<{ _id: FulfillmentStatus; orders: number }>([
      { $match: { 'fulfillments.seller': me } },
      { $group: { _id: { $let: { vars: { part: myPart(me) }, in: '$$part.status' } }, orders: { $sum: 1 } } },
    ]),
  ]);
  await Order.populate(docs, CUSTOMER);
  return { orders: present(docs, me), total, page, pages: Math.max(1, Math.ceil(total / limit)), counts: countsOf(counts) };
};

export const latestSellerOrders = async (me: Id, limit: number) =>
  present(await Order.find({ 'fulfillments.seller': me }).sort({ createdAt: -1 }).limit(limit).populate(CUSTOMER).lean(), me);

// ---------- The customers' notes ----------

/** Only notes of orders with something of this seller in it. */
export const listSellerNotes = async (me: Id, { status, search, page, limit }: SellerNoteFilters) => {
  // ($gt: '' leaves out null, which is what an order without a note has.)
  const notes = (show: SellerNoteFilters['status']): Condition => ({
    'items.seller': me,
    sellerNote: { $gt: '' },
    fulfillments: { $elemMatch: { seller: me, ...(show === 'open' && { status: { $in: OPEN_STATUSES } }) } },
  });
  const match: Condition = search ? { $and: [notes(status), { $or: [await searchFilter(me, search), { sellerNote: containing(search) }] }] } : notes(status);
  const [docs, total, all, open] = await Promise.all([
    Order.find(match).sort(SORTS.newest).skip(skipFor({ page, limit })).limit(limit).populate(CUSTOMER).lean(),
    Order.countDocuments(match),
    Order.countDocuments(notes('all')),
    Order.countDocuments(notes('open')),
  ]);
  return {
    notes: (docs as unknown as OrderDoc[]).flatMap((order): BeforeJson<SellerOrderNote>[] => {
      const part = partOf(order, me);
      if (!part) return [];
      const { id, orderNumber, createdAt, status, customerName, customerAvatar, items } = sellerOrder(order, part, me);
      return [{ id, orderNumber, createdAt, status, customerName, customerAvatar, items, note: order.sellerNote ?? '' }];
    }),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    counts: { all, open },
  };
};

// ---------- Statistics ----------

interface StatusRow {
  _id: FulfillmentStatus;
  orders: number;
  units: number;
  value: number;
  paid: number;
}

export const sellerOrderStats = async (me: Id): Promise<SellerOrderStats> => {
  const myLines = { $filter: { input: '$items', cond: { $eq: ['$$this.seller', me] } } };
  const rows = await Order.aggregate<StatusRow>([
    { $match: { 'fulfillments.seller': me } },
    { $project: { paymentStatus: 1, part: myPart(me), units: { $sum: { $map: { input: myLines, in: unitsLeft('$$this') } } } } },
    {
      $group: {
        _id: '$part.status',
        orders: { $sum: 1 },
        units: { $sum: '$units' },
        value: { $sum: '$part.subtotal' },
        paid: { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, '$part.subtotal', 0] } },
      },
    },
  ]);
  const sold = rows.filter((r) => !UNDONE.includes(r._id));
  const total = (field: 'orders' | 'units' | 'value' | 'paid', of = sold) => of.reduce((sum, r) => sum + r[field], 0);
  const orderValue = round2(total('value'));
  const paymentsReceived = round2(total('paid'));
  return {
    totalOrders: total('orders', rows),
    byStatus: countsOf(rows),
    itemsSold: total('units'),
    orderValue,
    averageOrderValue: round2(orderValue / (total('orders') || 1)),
    paymentsReceived,
    paymentsDue: round2(orderValue - paymentsReceived),
  };
};

// ---------- Changes ----------

const words = (status: FulfillmentStatus) => status.replaceAll('_', ' ');

type Saved = { order: BeforeJson<SellerOrderDetails> } | { problem: 'not_found' } | { problem: 'refused'; message: string };

const afterChange = async (me: Id, result: Awaited<ReturnType<typeof changeFulfillments>>): Promise<Saved> => {
  if ('problem' in result) return result;
  const order = await findSellerOrder(me, String(result.orderId));
  return order ? { order } : { problem: 'not_found' };
};

export const moveSellerOrder = async (me: Id, orderId: string, { status: to, note, failureReason, shipment }: UpdateSellerOrderRequest) =>
  afterChange(
    me,
    await changeFulfillments(orderId, (order) => {
      const part = partOf(order, me);
      if (!part) return null;
      const next = SELLER_NEXT[part.status];
      if (!next.includes(to)) {
        return {
          refused: next.length
            ? `This order is ${words(part.status)}, so it can only be moved to: ${next.map(words).join(' or ')}`
            : `This order is already ${words(part.status)} and can’t be changed`,
        };
      }
      return { parts: [part], to, by: { id: String(me), role: 'seller' }, note, failureReason, shipment };
    }),
  );
