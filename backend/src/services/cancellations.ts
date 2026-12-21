import type {
  AnswerCancelRequest,
  AskToCancelRequest,
  CancelReason,
  CancelRole,
  CancelRequest,
  FulfillmentStatus,
  RefundStatus,
  UpdateRefundRequest,
} from '@shopsphere/shared';
import mongoose from 'mongoose';
import Order, {
  ADMIN_CAN_CANCEL,
  ADMIN_CAN_OVERRIDE,
  CUSTOMER_CAN_ASK,
  CUSTOMER_CAN_CANCEL,
  SELLER_CAN_CANCEL,
  type CancellationEvent,
} from '../models/Order.ts';
import { together } from '../utils/transaction.ts';
import { releaseCoupon } from './coupons.ts';
import { asItWas, CHANGED_MEANWHILE, MAX_TRIES, orderStatusOf, sellerKey, stepsTo, type FulfillmentRecord, type OrderRecord } from './fulfillments.ts';
import { restock, type Restocked } from './inventory.ts';
import { allRefunded, returnableOf } from './returns.ts';
import { queueOrderEmails, reasonText } from './orderNotifications.ts';
import { productsChanged } from './productEvents.ts';
import { announceRestock } from './stockNotifications.ts';

// Cancelling orders or some of their items, by the customer, a seller or an admin (docs/CANCELLATIONS.md).
//
// All of them end in cancelLines(): who may cancel what is decided before, everything after that (stock,
// history, totals, refund, coupon, emails) is the same for everyone.

type Id = mongoose.Types.ObjectId;

const round2 = (n: number) => Math.round(n * 100) / 100;
const words = (status: FulfillmentStatus) => status.replaceAll('_', ' ');

type Problem = { problem: 'not_found' } | { problem: 'refused'; message: string };
const NOT_FOUND: Problem = { problem: 'not_found' };
const refused = (message: string): Problem => ({ problem: 'refused', message });

// ---------- What can be cancelled ----------

interface Line {
  item: OrderRecord['items'][number];
  part: FulfillmentRecord;
  /** How many aren't cancelled yet. */
  left: number;
}

const linesOf = (order: OrderRecord): Line[] =>
  order.items.flatMap((item) => {
    const part = order.fulfillments.find((f) => sellerKey(f.seller) === sellerKey(item.seller));
    if (!part) return [];
    // Of a delivered package, what came back or is on its way back can't be cancelled too.
    const left = part.status === 'cancelled' || part.status === 'returned' ? 0 : part.status === 'delivered' ? returnableOf(order, item) : item.quantity - (item.cancelledQuantity ?? 0);
    return [{ item, part, left }];
  });

interface Chosen {
  line: Line;
  quantity: number;
}

/** The lines that were asked for, with how many. Numbers that can't be right are refused, never adjusted. */
const choose = (lines: Line[], items: CancelInput['items']): Chosen[] | Problem => {
  if (!items) {
    const open = lines.filter((l) => l.left > 0).map((line) => ({ line, quantity: line.left }));
    return open.length ? open : refused('This is already cancelled');
  }
  const chosen: Chosen[] = [];
  for (const { productId, quantity } of items) {
    const line = lines.find((l) => String(l.item.product) === productId);
    if (!line) return NOT_FOUND;
    if (!line.left) return refused(`“${line.item.title}” is already cancelled`);
    if (quantity > line.left) return refused(`Only ${line.left} of “${line.item.title}” can still be cancelled`);
    chosen.push({ line, quantity });
  }
  return chosen;
};

// ---------- Cancelling ----------

export interface CancelInput {
  items?: { productId: string; quantity: number }[];
  reason: CancelReason;
  description?: string;
  requestId?: string;
}

interface Plan extends Pick<CancelInput, 'reason' | 'description' | 'requestId'> {
  chosen: Chosen[];
  by: { id: string; role: CancelRole };
  override?: boolean;
  requested?: boolean;
  answer?: string;
}

/** `repeated`: the same requestId was already handled. Nothing happened now. */
type Cancelled = { orderId: Id; repeated?: boolean };

export type CancelResult = Cancelled | Problem;

/** How an order looks after cancelling `chosen`. */
const changesFor = (order: OrderRecord, plan: Plan, cancellationId: Id, at: Date) => {
  const { chosen, by, reason, description = '' } = plan;
  const set: Record<string, unknown> = {};
  const push: Record<string, unknown> = {};
  const userId = new mongoose.Types.ObjectId(by.id);
  const after = new Map(order.fulfillments.map((f) => [f, f.status]));
  let amount = 0;

  for (const { line, quantity } of chosen) {
    const index = order.items.indexOf(line.item);
    set[`items.${index}.cancelledQuantity`] = line.item.quantity - line.left + quantity;
  }

  order.fulfillments.forEach((part, i) => {
    const mine = chosen.filter((c) => c.line.part === part);
    if (!mine.length) return;
    const path = `fulfillments.${i}`;
    const lines = linesOf(order).filter((l) => l.part === part);
    const remaining = lines.reduce((sum, l) => sum + l.left, 0) - mine.reduce((sum, c) => sum + c.quantity, 0);
    const coupon = part.discount ?? 0;
    const value = round2(mine.reduce((sum, c) => sum + c.line.item.price * c.quantity, 0));
    // The coupon belongs to the lines it took something off, so only those give some of it back.
    const reduced = round2(mine.reduce((sum, c) => sum + (c.line.item.fullPrice ? 0 : c.line.item.price * c.quantity), 0));
    const allReduced = round2(lines.reduce((sum, l) => sum + (l.item.fullPrice ? 0 : l.item.price * l.left), 0));

    if (remaining > 0) {
      // Some of it goes on, with the rest of the money and of the coupon.
      const share = Math.min(Math.floor((coupon * reduced) / (allReduced || 1)), reduced);
      amount += value - share;
      set[`${path}.subtotal`] = round2(part.subtotal - value);
      set[`${path}.discount`] = coupon - share;
      return;
    }
    amount += value - coupon;
    after.set(part, 'cancelled');
    set[`${path}.status`] = 'cancelled';
    set[`${path}.cancelReason`] = reasonText(reason, description);
    // What the part was worth when it was ordered, also if it was cancelled bit by bit.
    set[`${path}.subtotal`] = round2(lines.reduce((sum, l) => sum + l.item.price * l.item.quantity, 0));
    push[`${path}.statusHistory`] = { status: 'cancelled', at, updatedBy: userId, role: by.role, note: reasonText(reason, description) };
    if (part.cancelRequest?.status === 'open') {
      set[`${path}.cancelRequest.status`] = 'accepted';
      set[`${path}.cancelRequest.answer`] = plan.answer ?? '';
      set[`${path}.cancelRequest.answeredAt`] = at;
      set[`${path}.cancelRequest.answeredBy`] = userId;
    }
  });

  const status = orderStatusOf([...after.values()]);
  Object.assign(set, status !== order.status && { status });
  if (status !== order.status) push.statusHistory = { $each: stepsTo(order.status, status, at) };

  const all = status === 'cancelled';
  const paid = order.paymentStatus === 'paid';
  const toRefund = order.total - (order.refundAmount ?? 0);
  // Cancelled altogether: the delivery isn't paid for either.
  amount = round2(Math.max(0, all ? (paid ? toRefund : order.total) : amount));
  if (paid) {
    amount = Math.min(amount, round2(toRefund));
    set.refundAmount = round2((order.refundAmount ?? 0) + amount);
  } else if (!all && order.paymentStatus !== 'refunded') {
    // The customer doesn't pay for what won't come. An order that is cancelled altogether keeps its total.
    set.total = round2(Math.max(0, order.total - amount));
    set.cancelledAmount = round2((order.cancelledAmount ?? 0) + amount);
  }

  push.cancellations = {
    _id: cancellationId,
    at,
    by: userId,
    role: by.role,
    reason,
    description,
    type: all ? 'order' : 'items',
    requested: plan.requested ?? false,
    override: plan.override ?? false,
    items: chosen.map(({ line: { item, part }, quantity }) => ({
      product: item.product,
      title: item.title,
      image: item.image ?? '',
      price: item.price,
      ...(item.seller && { seller: item.seller }),
      quantity,
      previousStatus: part.status,
    })),
    previousOrderStatus: order.status,
    newOrderStatus: status,
    amount,
    ...(paid && amount > 0 && { refund: { status: 'pending', amount, updatedAt: at } }),
    ...(plan.requestId && { requestId: plan.requestId }),
  };
  push.pendingRestocks = String(cancellationId);
  push.pendingEmails = `cancellation:${cancellationId}` satisfies CancellationEvent;
  return { update: { $set: set, $push: push, $inc: { revision: 1 } }, all };
};

/**
 * Cancels what `decide` chooses. It gets the order as it is now, and is asked again when someone else
 * changed the order in between. Of several requests at once only one can cancel the same item.
 */
const cancelLines = async (orderId: string, requestId: string | undefined, decide: (order: OrderRecord) => Plan | Problem): Promise<Cancelled | Problem> => {
  const cancellationId = new mongoose.Types.ObjectId();
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    const order = (await Order.findById(orderId).lean()) as unknown as OrderRecord | null;
    if (!order) return NOT_FOUND;
    // Saved by an earlier attempt whose answer got lost.
    if (order.cancellations?.some((c) => c._id.equals(cancellationId))) return { orderId: order._id };
    const plan = decide(order);
    // A repeated request finds everything cancelled already: that is not a problem then.
    if ('problem' in plan) return plan;
    if (requestId && order.cancellations?.some((c) => c.requestId === requestId && String(c.by) === plan.by.id)) {
      return { orderId: order._id, repeated: true };
    }

    const { update, all } = changesFor(order, plan, cancellationId, new Date());
    let restocked: Restocked = { back: [], changed: [] };
    const saved = await together(async (session) => {
      const { modifiedCount } = await Order.updateOne(asItWas(order), update, { session });
      if (!modifiedCount) return false;
      const work = restock(order._id, cancellationId, session);
      // Without a transaction the order is cancelled now, whatever happens next: finishRestocks() tries again.
      restocked = await (session
        ? work
        : work.catch((err: Error) => {
            console.error(`[stock] cancellation ${cancellationId} not finished:`, err.message);
            return { back: [], changed: [] };
          }));
      if (all && order.couponCode) await releaseCoupon(order.couponCode, order._id, session);
      return true;
    });
    if (!saved) continue;
    void queueOrderEmails(order._id);
    // Sold out until now: the customers waiting for it are emailed, in the background.
    void announceRestock(restocked.back);
    // Enough again, or still low: the stock alerts follow.
    void productsChanged(restocked.changed);
    return { orderId: order._id };
  }
  return refused(CHANGED_MEANWHILE);
};

/** The same cancellation sent twice: true when this person already did it. */
const isRepeat = (order: OrderRecord, requestId: string | undefined, userId: string) =>
  Boolean(requestId && order.cancellations?.some((c) => c.requestId === requestId && String(c.by) === userId));

const statusProblem = (status: FulfillmentStatus, hint: string) =>
  status === 'delivery_failed'
    ? refused('The parcel couldn’t be delivered and is on its way back. ShopSphere decides whether it is cancelled.')
    : status === 'shipped' || status === 'out_for_delivery'
    ? refused(`The parcel is already on its way, so you can’t cancel it any more. ${hint}`)
    : refused(`This order is already ${words(status)} and can’t be cancelled`);

/** The customer: their own order, until a seller starts preparing it. */
export const cancelOwnOrder = (userId: string, orderId: string, input: CancelInput) =>
  cancelLines(orderId, input.requestId, (order) => {
    if (String(order.user) !== userId) return NOT_FOUND;
    const by = { id: userId, role: 'customer' as const };
    if (isRepeat(order, input.requestId, userId)) return { ...input, chosen: [], by };
    const chosen = choose(linesOf(order), input.items);
    if ('problem' in chosen) return chosen;
    const late = chosen.find((c) => !CUSTOMER_CAN_CANCEL.includes(c.line.part.status));
    if (!late) return { ...input, chosen, by };
    const { item, part } = late.line;
    return CUSTOMER_CAN_ASK.includes(part.status)
      ? refused(`“${item.title}” is already being prepared. You can ask the seller to cancel it.`)
      : statusProblem(part.status, 'Please contact ShopSphere.');
  });

/** A seller: only their own items, until the parcel is on its way. */
export const cancelSellerOrder = (seller: Id, orderId: string, input: CancelInput) =>
  cancelLines(orderId, input.requestId, (order) => {
    const part = order.fulfillments.find((f) => f.seller?.equals(seller));
    if (!part) return NOT_FOUND;
    const by = { id: String(seller), role: 'seller' as const };
    if (isRepeat(order, input.requestId, by.id)) return { ...input, chosen: [], by };
    if (!SELLER_CAN_CANCEL.includes(part.status)) return statusProblem(part.status, 'Please contact ShopSphere.');
    const chosen = choose(linesOf(order).filter((l) => l.part === part), input.items);
    return 'problem' in chosen ? chosen : { ...input, chosen, by };
  });

/** An admin: any order. Shipped and delivered items only with `override`, delivered ones only by name. */
export const cancelAsAdmin = (adminId: string, orderId: string, { override = false, ...input }: CancelInput & { override?: boolean }) =>
  cancelLines(orderId, input.requestId, (order) => {
    const by = { id: adminId, role: 'admin' as const };
    if (isRepeat(order, input.requestId, adminId)) return { ...input, chosen: [], by };
    const lines = linesOf(order);
    const reachable = input.items ? lines : lines.filter((l) => l.part.status !== 'delivered' && l.part.status !== 'returned');
    if (!reachable.length) return refused(`This order is already ${order.status} and can’t be cancelled`);
    const chosen = choose(reachable, input.items);
    if ('problem' in chosen) return chosen;
    const allowed = override ? [...ADMIN_CAN_CANCEL, ...ADMIN_CAN_OVERRIDE] : ADMIN_CAN_CANCEL;
    const late = chosen.find((c) => !allowed.includes(c.line.part.status));
    if (late) {
      const { status } = late.line.part;
      return refused(
        ADMIN_CAN_OVERRIDE.includes(status)
          ? `“${late.line.item.title}” is already ${words(status)}. Cancelling it goes beyond the normal rules, so that has to be confirmed.`
          : `“${late.line.item.title}” is already ${words(status)} and can’t be cancelled`,
      );
    }
    // Only what was really an exception is marked as one.
    return { ...input, chosen, by, override: chosen.some((c) => !ADMIN_CAN_CANCEL.includes(c.line.part.status)) };
  });

// ---------- Asking for it ----------

/** The customer asks to cancel a part that is being prepared. Once for each part. */
export const askToCancel = async (userId: string, orderId: string, { fulfillmentId, reason, description = '' }: AskToCancelRequest): Promise<Cancelled | Problem> => {
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    const order = (await Order.findOne({ _id: orderId, user: userId }).lean()) as unknown as OrderRecord | null;
    const index = order?.fulfillments.findIndex((f) => String(f._id) === fulfillmentId) ?? -1;
    if (!order || index < 0) return NOT_FOUND;
    const part = order.fulfillments[index];
    if (part.cancelRequest) {
      return refused(part.cancelRequest.status === 'open' ? 'You already asked to cancel this. The seller will answer soon.' : 'Your request was already answered');
    }
    if (CUSTOMER_CAN_CANCEL.includes(part.status)) return refused('You can cancel this yourself: nobody has started preparing it yet');
    if (!CUSTOMER_CAN_ASK.includes(part.status)) return statusProblem(part.status, 'Please contact ShopSphere.');

    const { modifiedCount } = await Order.updateOne(asItWas(order), {
      $set: { [`fulfillments.${index}.cancelRequest`]: { status: 'open', reason, description, at: new Date() } },
      $push: { pendingEmails: `cancel_asked:${fulfillmentId}` satisfies CancellationEvent },
      $inc: { revision: 1 },
    });
    if (!modifiedCount) continue;
    void queueOrderEmails(order._id);
    return { orderId: order._id };
  }
  return refused(CHANGED_MEANWHILE);
};

const NO_REQUEST = refused('There is no open cancellation request for this order');

/** Agreeing cancels the part. `seller`: only their own part; admins name the part. */
export const answerCancelRequest = async (
  by: { id: string; role: 'seller' | 'admin' },
  orderId: string,
  { decision, answer = '' }: AnswerCancelRequest,
  fulfillmentId?: string,
): Promise<Cancelled | Problem> => {
  const partOf = (order: OrderRecord) =>
    order.fulfillments.find((f) => (by.role === 'seller' ? String(f.seller ?? '') === by.id : String(f._id) === fulfillmentId));

  if (decision === 'accept') {
    return cancelLines(orderId, undefined, (order) => {
      const part = partOf(order);
      if (!part) return NOT_FOUND;
      if (part.cancelRequest?.status !== 'open') return NO_REQUEST;
      const chosen = choose(linesOf(order).filter((l) => l.part === part), undefined);
      if ('problem' in chosen) return chosen;
      const { reason, description } = part.cancelRequest;
      return { chosen, by, reason, description, requested: true, answer };
    });
  }

  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    const order = (await Order.findById(orderId).lean()) as unknown as OrderRecord | null;
    const part = order && partOf(order);
    if (!part) return NOT_FOUND;
    if (part.cancelRequest?.status !== 'open') return NO_REQUEST;
    const path = `fulfillments.${order.fulfillments.indexOf(part)}.cancelRequest`;
    const { modifiedCount } = await Order.updateOne(asItWas(order), {
      $set: {
        [`${path}.status`]: 'declined' satisfies CancelRequest['status'],
        [`${path}.answer`]: answer,
        [`${path}.answeredAt`]: new Date(),
        [`${path}.answeredBy`]: new mongoose.Types.ObjectId(by.id),
      },
      $push: { pendingEmails: `cancel_declined:${part._id}` satisfies CancellationEvent },
      $inc: { revision: 1 },
    });
    if (!modifiedCount) continue;
    void queueOrderEmails(order._id);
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
 * How far a refund is. There is no payment gateway, so an admin sends the money and says so here. The
 * order itself only becomes 'refunded' once all of it was cancelled and every refund has been sent.
 */
export const updateRefund = async (adminId: string, orderId: string, cancellationId: string, { status, reference }: UpdateRefundRequest): Promise<Cancelled | Problem> => {
  for (let attempt = 0; attempt < MAX_TRIES; attempt++) {
    const order = (await Order.findById(orderId).lean()) as unknown as OrderRecord | null;
    const index = order?.cancellations?.findIndex((c) => String(c._id) === cancellationId) ?? -1;
    if (!order?.cancellations || index < 0) return NOT_FOUND;
    const refund = order.cancellations[index].refund;
    if (!refund) return refused('Nothing was paid for this, so there is nothing to refund');
    if (!REFUND_NEXT[refund.status].includes(status)) return refused(`This refund is already ${refund.status}`);

    const path = `cancellations.${index}.refund`;
    const settled = status === 'refunded' && allRefunded(order, { cancellation: cancellationId });
    const { modifiedCount } = await Order.updateOne(asItWas(order), {
      $set: {
        [`${path}.status`]: status,
        [`${path}.updatedAt`]: new Date(),
        [`${path}.updatedBy`]: new mongoose.Types.ObjectId(adminId),
        ...(reference && { [`${path}.reference`]: reference }),
        ...(settled && { paymentStatus: 'refunded' }),
      },
      ...(status === 'refunded' && { $push: { pendingEmails: `refunded:${cancellationId}` satisfies CancellationEvent } }),
      $inc: { revision: 1 },
    });
    if (!modifiedCount) continue;
    void queueOrderEmails(order._id);
    return { orderId: order._id };
  }
  return refused(CHANGED_MEANWHILE);
};
