import type { AnswerReturnRequest, RefundStatus, RequestReturnRequest, ReturnRecord, ReturnStatus, UpdateReturnRefundRequest } from '@shopsphere/shared';
import mongoose from 'mongoose';
import Order, { publicReturn, returnUntilOf, returnWindowDays, type ReturnDoc, type ReturnNoticeEvent } from '../models/Order.ts';
import type { BeforeJson } from '../utils/apiResponse.ts';
import { together } from '../utils/transaction.ts';
import { skipFor } from '../validators/commonValidator.ts';
import { asItWas, CHANGED_MEANWHILE, MAX_TRIES, orderStatusOf, sellerKey, stepsTo, type FulfillmentRecord, type OrderRecord } from './fulfillments.ts';
import { restockReturn, type Restocked } from './inventory.ts';
import { queueOrderEmails } from './orderNotifications.ts';
import { productsChanged } from './productEvents.ts';
import { announceRestock } from './stockNotifications.ts';

// Returning delivered items (docs/RETURNS.md).
//
//   requested ──approve──▶ approved ──complete──▶ completed   (the items came back)
//       └──────reject──────────┴──────reject──────▶ rejected
//
// The customer asks within the return window (RETURN_WINDOW_DAYS after the package was delivered, 7 by default),
// for some or all of what they kept. The seller of the package decides; ShopSphere (an admin) decides for its own
// products and can step in for any. Only when the items are back (complete) does anything change about money and
// stock, in one write, as a cancellation after payment does (services/cancellations.ts):
//   - items[].returnedQuantity goes up, so analytics and the shelves count them as not sold;
//   - the package's coupon share goes down by the part that belongs to the returned items;
//   - a refund of what was paid for them (less that coupon share) is due; an admin sends it, as for cancellations;
//   - the items go back in stock, unless the seller keeps them out (a damaged item can't be sold again);
//   - when nothing of the package is left, the package is 'returned'.
// Rejected and still open returns change nothing.

type Id = mongoose.Types.ObjectId;
type Problem = { problem: 'not_found' } | { problem: 'refused'; message: string };
type Done = { orderId: Id; repeated?: boolean };

const NOT_FOUND: Problem = { problem: 'not_found' };
const refused = (message: string): Problem => ({ problem: 'refused', message });
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Requested and approved returns: their items are on their way back, so they can't be asked for again. */
export const OPEN_RETURNS: readonly ReturnStatus[] = ['requested', 'approved'];

type Item = OrderRecord['items'][number];

/** How many of a line the customer kept: not cancelled, not returned. */
export const keptOf = (item: Item) => Math.max(0, item.quantity - (item.cancelledQuantity ?? 0) - (item.returnedQuantity ?? 0));

/** How many of a line are in returns that are still open. */
const openOf = (order: OrderRecord, item: Item) =>
  (order.returns ?? [])
    .filter((r) => OPEN_RETURNS.includes(r.status) && sellerKey(r.seller) === sellerKey(item.seller))
    .flatMap((r) => r.items)
    .filter((i) => i.product.equals(item.product))
    .reduce((n, i) => n + i.quantity, 0);

/** What can still be asked to be returned of a line. Also what an admin can still cancel of a delivered one. */
export const returnableOf = (order: OrderRecord, item: Item) => Math.max(0, keptOf(item) - openOf(order, item));

const dayText = (d: Date) => d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Dhaka' });

// ---------- Asking ----------

/** The customer asks to return some of what was delivered in one package. */
export const requestReturn = async (
  userId: string,
  orderId: string,
  { fulfillmentId, items, reason, description = '', requestId }: RequestReturnRequest,
  now = new Date(),
): Promise<Done | Problem> => {
  const returnId = new mongoose.Types.ObjectId();
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    const order = (await Order.findOne({ _id: orderId, user: userId }).lean()) as unknown as OrderRecord | null;
    if (!order) return NOT_FOUND;
    if (order.returns?.some((r) => r._id.equals(returnId))) return { orderId: order._id };
    if (requestId && order.returns?.some((r) => r.requestId === requestId)) return { orderId: order._id, repeated: true };
    const part = order.fulfillments.find((f) => String(f._id) === fulfillmentId);
    if (!part) return NOT_FOUND;
    if (part.status !== 'delivered') return refused('Only delivered items can be returned');
    const until = returnUntilOf(part);
    if (!until || now > until) {
      return refused(`Returns are possible for ${returnWindowDays()} days after delivery. For this package that ended on ${until ? dayText(until) : 'its delivery day'}.`);
    }

    const chosen: { item: Item; quantity: number }[] = [];
    for (const { productId, quantity } of items) {
      const item = order.items.find((i) => String(i.product) === productId && sellerKey(i.seller) === sellerKey(part.seller));
      if (!item) return NOT_FOUND;
      if (chosen.some((c) => c.item === item)) return refused(`“${item.title}” is named twice`);
      const left = returnableOf(order, item);
      if (!left) return refused(`“${item.title}” can’t be returned: it is already returned, cancelled or in another return`);
      if (quantity > left) return refused(`Only ${left} of “${item.title}” can be returned`);
      chosen.push({ item, quantity });
    }

    const userObjectId = new mongoose.Types.ObjectId(userId);
    const { modifiedCount } = await Order.updateOne(asItWas(order), {
      $push: {
        returns: {
          _id: returnId,
          at: now,
          by: userObjectId,
          fulfillment: part._id,
          ...(part.seller && { seller: part.seller }),
          reason,
          description,
          items: chosen.map(({ item, quantity }) => ({
            product: item.product,
            title: item.title,
            image: item.image ?? '',
            price: item.price,
            ...(item.seller && { seller: item.seller }),
            quantity,
          })),
          status: 'requested',
          history: [{ status: 'requested', at: now, by: userObjectId, role: 'customer', note: '' }],
          ...(requestId && { requestId }),
        },
        pendingEmails: `return_requested:${returnId}` satisfies ReturnNoticeEvent,
      },
      $inc: { revision: 1 },
    });
    if (!modifiedCount) continue;
    void queueOrderEmails(order._id);
    return { orderId: order._id };
  }
  return refused(CHANGED_MEANWHILE);
};

// ---------- Answering ----------

/** Which decision moves which status on. */
const NEXT: Record<AnswerReturnRequest['decision'], { from: ReturnStatus[]; to: ReturnStatus }> = {
  approve: { from: ['requested'], to: 'approved' },
  reject: { from: ['requested', 'approved'], to: 'rejected' },
  complete: { from: ['approved'], to: 'completed' },
};

const STATUS_WORDS: Record<ReturnStatus, string> = { requested: 'waiting for an answer', approved: 'approved', rejected: 'rejected', completed: 'completed' };

/** What completing a return changes about the order: items, coupon share, refund, package status. */
const completion = (order: OrderRecord, r: ReturnDoc, at: Date, by: { id: string; role: 'seller' | 'admin' }) => {
  const set: Record<string, unknown> = {};
  const push: Record<string, unknown> = {};
  const partIndex = order.fulfillments.findIndex((f) => f._id.equals(r.fulfillment));
  const part = order.fulfillments[partIndex] as FulfillmentRecord;
  const lines = order.items.filter((i) => sellerKey(i.seller) === sellerKey(part.seller));

  let value = 0;
  let reduced = 0;
  for (const ri of r.items) {
    const index = order.items.findIndex((i) => i.product.equals(ri.product) && sellerKey(i.seller) === sellerKey(part.seller));
    const item = order.items[index];
    set[`items.${index}.returnedQuantity`] = (item.returnedQuantity ?? 0) + ri.quantity;
    value += ri.price * ri.quantity;
    if (!item.fullPrice) reduced += ri.price * ri.quantity;
  }
  value = round2(value);
  reduced = round2(reduced);

  // The coupon belongs to the lines it took something off, so the returned ones take their share of it with them.
  const coupon = part.discount ?? 0;
  const keptReduced = round2(lines.reduce((sum, l) => sum + (l.fullPrice ? 0 : l.price * keptOf(l)), 0));
  const returnedUnits = r.items.reduce((n, i) => n + i.quantity, 0);
  const keptUnits = lines.reduce((n, l) => n + keptOf(l), 0);
  const nothingLeft = returnedUnits >= keptUnits;
  const share = nothingLeft ? coupon : Math.min(Math.floor((coupon * reduced) / (keptReduced || 1)), reduced);
  set[`fulfillments.${partIndex}.discount`] = round2(coupon - share);

  // With Cash on Delivery the money changed hands at the door, so what was paid for the items is owed back.
  const toRefund = round2(order.total - (order.refundAmount ?? 0));
  const amount = round2(Math.min(Math.max(0, value - share), Math.max(0, toRefund)));
  const path = `returns.${order.returns!.indexOf(r)}`;
  set[`${path}.amount`] = amount;
  if (amount > 0) {
    set[`${path}.refund`] = { status: 'pending', amount, updatedAt: at };
    set.refundAmount = round2((order.refundAmount ?? 0) + amount);
  }

  if (nothingLeft) {
    const statuses = order.fulfillments.map((f, i) => (i === partIndex ? 'returned' : f.status));
    const status = orderStatusOf(statuses);
    set[`fulfillments.${partIndex}.status`] = 'returned';
    push[`fulfillments.${partIndex}.statusHistory`] = { status: 'returned', at, updatedBy: new mongoose.Types.ObjectId(by.id), role: by.role, note: 'Everything delivered came back' };
    if (status !== order.status) {
      set.status = status;
      push.statusHistory = { $each: stepsTo(order.status, status, at) };
    }
  }
  return { set, push };
};

/**
 * The seller of the package, or an admin, answers a return. `by.role` 'seller': only returns of their own package.
 * Completing it can put the items back in stock (`restock`, default true).
 */
export const answerReturn = async (
  by: { id: string; role: 'seller' | 'admin' },
  orderId: string,
  returnId: string,
  { decision, note = '', restock = true }: AnswerReturnRequest,
): Promise<Done | Problem> => {
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    const order = (await Order.findById(orderId).lean()) as unknown as OrderRecord | null;
    const r = order?.returns?.find((x) => String(x._id) === returnId);
    if (!order || !r) return NOT_FOUND;
    if (by.role === 'seller' && sellerKey(r.seller) !== by.id) return NOT_FOUND;
    const step = NEXT[decision];
    if (!step.from.includes(r.status)) {
      return refused(r.status === 'requested' && decision === 'complete' ? 'Approve the return first' : `This return is already ${STATUS_WORDS[r.status]}`);
    }

    const at = new Date();
    const path = `returns.${order.returns!.indexOf(r)}`;
    const set: Record<string, unknown> = { [`${path}.status`]: step.to };
    const push: Record<string, unknown> = {
      [`${path}.history`]: { status: step.to, at, by: new mongoose.Types.ObjectId(by.id), role: by.role, note },
      pendingEmails: `return_${step.to}:${returnId}` satisfies ReturnNoticeEvent,
    };
    if (decision === 'complete') {
      const changes = completion(order, r, at, by);
      Object.assign(set, changes.set, { [`${path}.restock`]: restock });
      Object.assign(push, changes.push);
      if (restock) push.pendingRestocks = `return:${returnId}`;
    }

    let restocked: Restocked = { back: [], changed: [] };
    const saved = await together(async (session) => {
      const { modifiedCount } = await Order.updateOne(asItWas(order), { $set: set, $push: push, $inc: { revision: 1 } }, { session });
      if (!modifiedCount) return false;
      if (decision === 'complete' && restock) {
        const work = restockReturn(order._id, r._id, session);
        restocked = await (session
          ? work
          : work.catch((err: Error) => {
              console.error(`[stock] return ${returnId} not finished:`, err.message);
              return { back: [], changed: [] };
            }));
      }
      return true;
    });
    if (!saved) continue;
    void queueOrderEmails(order._id);
    void announceRestock(restocked.back);
    void productsChanged(restocked.changed);
    return { orderId: order._id };
  }
  return refused(CHANGED_MEANWHILE);
};

// ---------- Refunds ----------

const REFUND_NEXT: Record<RefundStatus, RefundStatus[]> = {
  pending: ['processing', 'refunded', 'failed'],
  processing: ['refunded', 'failed'],
  failed: ['processing', 'refunded'],
  refunded: [],
};

/**
 * Nothing of the order is left (every package cancelled or returned) and every refund of it was sent: the order
 * is 'refunded'. `sent`: the refund that is being sent now.
 */
export const allRefunded = (order: OrderRecord, sent: { cancellation?: string; return?: string }) =>
  order.paymentStatus === 'paid' &&
  order.fulfillments.every((f) => f.status === 'cancelled' || f.status === 'returned') &&
  (order.cancellations ?? []).every((c) => String(c._id) === sent.cancellation || !c.refund || c.refund.status === 'refunded') &&
  (order.returns ?? []).every((r) => String(r._id) === sent.return || !r.refund || r.refund.status === 'refunded');

/** An admin sent (or tries to send) the money of a completed return. */
export const updateReturnRefund = async (adminId: string, orderId: string, returnId: string, { status, reference }: UpdateReturnRefundRequest): Promise<Done | Problem> => {
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    const order = (await Order.findById(orderId).lean()) as unknown as OrderRecord | null;
    const index = order?.returns?.findIndex((r) => String(r._id) === returnId) ?? -1;
    if (!order?.returns || index < 0) return NOT_FOUND;
    const refund = order.returns[index].refund;
    if (!refund) return refused(order.returns[index].status === 'completed' ? 'Nothing was paid for these items, so there is nothing to refund' : 'The items have to come back first');
    if (!REFUND_NEXT[refund.status].includes(status)) return refused(`This refund is already ${refund.status}`);

    const path = `returns.${index}.refund`;
    const settled = status === 'refunded' && allRefunded(order, { return: returnId });
    const { modifiedCount } = await Order.updateOne(asItWas(order), {
      $set: {
        [`${path}.status`]: status,
        [`${path}.updatedAt`]: new Date(),
        [`${path}.updatedBy`]: new mongoose.Types.ObjectId(adminId),
        ...(reference && { [`${path}.reference`]: reference }),
        ...(settled && { paymentStatus: 'refunded' }),
      },
      ...(status === 'refunded' && { $push: { pendingEmails: `return_refunded:${returnId}` satisfies ReturnNoticeEvent } }),
      $inc: { revision: 1 },
    });
    if (!modifiedCount) continue;
    void queueOrderEmails(order._id);
    return { orderId: order._id };
  }
  return refused(CHANGED_MEANWHILE);
};

// ---------- The admin list ----------

/** Returns of every order, newest first, with the order and the customer's name. */
export const listReturns = async ({ status = 'all', page, limit }: { status?: ReturnStatus | 'all'; page: number; limit: number }) => {
  const match = status === 'all' ? {} : { 'returns.status': status };
  const [facet] = await Order.aggregate<{
    rows: { order: { _id: Id; orderNumber: string; paymentStatus: ReturnRecord['order']['paymentStatus']; fulfillments: FulfillmentRecord[] }; r: ReturnDoc; customer: { name?: string }[] }[];
    total: { n: number }[];
    open: { n: number }[];
  }>([
    { $match: { 'returns.0': { $exists: true } } },
    { $project: { orderNumber: 1, paymentStatus: 1, user: 1, fulfillments: { _id: 1, shopName: 1 }, returns: 1 } },
    { $unwind: '$returns' },
    {
      $facet: {
        open: [{ $match: { 'returns.status': { $in: OPEN_RETURNS } } }, { $count: 'n' }],
        total: [{ $match: match }, { $count: 'n' }],
        rows: [
          { $match: match },
          { $sort: { 'returns.at': -1, _id: -1 } },
          { $skip: skipFor({ page, limit }) },
          { $limit: limit },
          { $lookup: { from: 'users', localField: 'user', foreignField: '_id', pipeline: [{ $project: { name: 1 } }], as: 'customer' } },
          { $project: { r: '$returns', customer: 1, order: { _id: '$_id', orderNumber: '$orderNumber', paymentStatus: '$paymentStatus', fulfillments: '$fulfillments' } } },
        ],
      },
    },
  ]);
  const total = facet?.total[0]?.n ?? 0;
  const returns: BeforeJson<ReturnRecord>[] = (facet?.rows ?? []).map(({ order, r, customer }) => ({
    ...publicReturn(r, order.fulfillments.find((f) => f._id.equals(r.fulfillment))?.shopName ?? ''),
    order: { id: String(order._id), orderNumber: order.orderNumber, paymentStatus: order.paymentStatus },
    customerName: customer[0]?.name ?? 'Deleted account',
  }));
  return { returns, total, page, pages: Math.max(1, Math.ceil(total / limit)), open: facet?.open[0]?.n ?? 0 };
};
