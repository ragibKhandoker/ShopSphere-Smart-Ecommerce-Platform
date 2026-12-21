import type { CancelReason, FulfillmentStatus } from '@shopsphere/shared';
import type mongoose from 'mongoose';
import Order, {
  CANCEL_REASON_LABELS,
  type CancellationDoc,
  type CancellationEvent,
  type CancelRequestRecord,
  type FulfillmentEvent,
  type OrderEvent,
  RETURN_REASON_LABELS,
  type ReturnDoc,
  type ReturnNoticeEvent,
} from '../models/Order.ts';
import User from '../models/User.js';
import type { EmailData, EmailTemplate } from '../views/emails/index.ts';
import type { CancellationEmailData } from '../views/emails/cancellationEmails.ts';
import type { NewOrderEmailData, OrderEmailData, Shipment } from '../views/emails/orderEmails.ts';
import {
  adminCancelRequestNotice,
  adminDeliveryFailedNotice,
  adminNewOrderNotice,
  adminPaidNotice,
  adminReturnRefundNotice,
  returnAnswerNotice,
  returnRequestedNotice,
  returnSentNotice,
  type ReturnNoticeData,
  cancellationNotice,
  cancelRequestSentNotice,
  newOrderNotice,
  orderNotice,
  parcelNotice,
  sellerPaidNotice,
  type Notice,
} from '../views/notifications/index.ts';
import { queueEmail } from './emailService.ts';
import { tell } from './noticeDelivery.ts';
import { notify, notifyMany } from './notifications.ts';
import { reviewReferral } from './referralRewards.ts';

// Emails and notifications (docs/NOTIFICATIONS.md) about an order.
//
// Whoever changes an order writes the event to `pendingEmails` in the same database write, so the
// change and the wish to email about it are saved together or not at all. queueOrderEmails() then turns
// the events into notifications and email jobs. If the server stops in between, queueMissedOrderEmails()
// does it later. Both have the event as their unique key, so nothing arrives twice.
//
// 'paid' must only be added where the server itself knows that the money arrived: today when an admin
// marks a cash on delivery order as delivered or confirms its payment, later in the verified callback of
// a payment gateway.
//
// 'placed' also tells every seller in the order about their own items.
//
// Every event also makes the server look at the customer's referral again (docs/REFERRALS.md): the order may
// complete it, or undo it.
//
// Admins (every active admin account) hear about new orders, cancellation requests, payments and failed
// deliveries. The customer also gets a copy of their own cancellation request.
//
// An event is about the whole order ('shipped'), about the part of one seller ('shipped:<part id>'), or about
// a cancellation ('cancellation:<its id>'), which the sellers of the items hear about too.

interface OrderDoc {
  _id: mongoose.Types.ObjectId;
  user: mongoose.Types.ObjectId;
  orderNumber: string;
  createdAt: Date;
  items: (OrderEmailData['items'][number] & { seller?: mongoose.Types.ObjectId; cancelledQuantity?: number })[];
  shippingAddress: OrderEmailData['shippingAddress'];
  paymentMethod: string;
  paymentStatus: string;
  paidAt?: Date;
  itemsTotal: number;
  shippingFee: number;
  discount?: number;
  couponCode?: string;
  shippingDiscount?: number;
  sellerNote?: string | null;
  total: number;
  status: string;
  shipment?: Shipment;
  statusHistory: { status: string; at: Date }[];
  fulfillments: {
    _id: mongoose.Types.ObjectId;
    seller?: mongoose.Types.ObjectId;
    shopName: string;
    status: FulfillmentStatus;
    statusHistory: { status: FulfillmentStatus; at: Date; note?: string }[];
    shipment?: Shipment;
    cancelReason?: string;
    cancelRequest?: CancelRequestRecord;
  }[];
  cancellations?: CancellationDoc[];
  returns?: ReturnDoc[];
  pendingEmails?: (OrderEvent | FulfillmentEvent | CancellationEvent | ReturnNoticeEvent)[];
}

const TEMPLATES: Record<OrderEvent, EmailTemplate> = {
  placed: 'orderConfirmation',
  shipped: 'orderShipped',
  delivered: 'orderStatus',
  cancelled: 'orderStatus',
  paid: 'paymentConfirmation',
};

const emailData = (order: OrderDoc, name: string, event: OrderEvent) => ({
  name,
  orderId: String(order._id),
  orderNumber: order.orderNumber,
  placedAt: order.createdAt,
  items: order.items.map(({ title, image, price, quantity }) => ({ title, image, price, quantity })),
  itemsTotal: order.itemsTotal,
  shippingFee: order.shippingFee,
  discount: order.discount ?? 0,
  ...(order.couponCode && { couponCode: order.couponCode }),
  ...(order.shippingDiscount && { shippingDiscount: order.shippingDiscount }),
  ...(order.sellerNote && { sellerNote: order.sellerNote }),
  total: order.total,
  paymentMethod: order.paymentMethod,
  shippingAddress: order.shippingAddress,
  ...(order.shipment && { shipment: order.shipment }),
  paid: order.paymentStatus === 'paid',
  reviewable: order.items.some((i) => Boolean(i.seller)),
  at: (event === 'paid' ? order.paidAt : order.statusHistory.find((e) => e.status === event)?.at) ?? order.createdAt,
  status: event,
});

type Items = OrderDoc['items'];

/** Without what was cancelled one by one. */
const stillOrdered = (items: Items, status: FulfillmentStatus) =>
  items
    .map(({ title, image, price, quantity, cancelledQuantity = 0 }) => ({ title, image, price, quantity: status === 'cancelled' ? quantity : quantity - cancelledQuantity }))
    .filter((i) => i.quantity > 0);

/** null when the order has no such part, or it never had that status. */
const packageEmailData = (order: OrderDoc, name: string, status: string, partId: string, time: number) => {
  const part = order.fulfillments.find((f) => String(f._id) === partId);
  // A parcel can fail to arrive and go out again: `time` says which of those this is about.
  const steps = part?.statusHistory.flatMap((e, i) => (e.status === status ? [i] : [])) ?? [];
  const step = steps[time - 1];
  if (!part || step === undefined) return null;
  const items = order.items.filter((i) => String(i.seller ?? '') === String(part.seller ?? ''));
  return {
    ...emailData(order, name, 'placed'),
    items: stillOrdered(items, part.status),
    shopName: part.shopName,
    previousStatus: part.statusHistory[step - 1]?.status ?? null,
    status: part.statusHistory[step].status,
    at: part.statusHistory[step].at,
    partOfOrder: order.fulfillments.length > 1,
    reviewable: Boolean(part.seller),
    ...(part.shipment && { shipment: part.shipment }),
    ...(part.cancelReason && { cancelReason: part.cancelReason }),
    orderCancelled: order.statusHistory.some((e) => e.status === 'cancelled'),
  };
};

/** The new order, for each seller in it: only their own items, as they were ordered. */
const newOrderMails = (order: OrderDoc, customerName: string) =>
  order.fulfillments.flatMap(({ seller }) => {
    if (!seller) return []; // ShopSphere's own products: admins see them in their list.
    const items = order.items
      .filter((i) => i.seller?.equals(seller))
      .map(({ title, image, price, quantity }) => ({ title, image, price, quantity }));
    const data: Omit<NewOrderEmailData, 'name'> = {
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      placedAt: order.createdAt,
      items,
      subtotal: items.reduce((sum, i) => sum + i.price * i.quantity, 0),
      customerName,
      city: order.shippingAddress.city,
      paymentMethod: order.paymentMethod,
      ...(order.sellerNote && { sellerNote: order.sellerNote }),
    };
    return [{ seller, data }];
  });

// ---------- Cancellations ----------

export const reasonText = (reason: CancelReason, description?: string) => {
  const label = CANCEL_REASON_LABELS[reason] ?? reason;
  if (!description) return label;
  return reason === 'other' ? description : `${label}: ${description}`;
};

type SellerId = mongoose.Types.ObjectId | undefined;
const sameSeller = (a: SellerId, b: SellerId) => String(a ?? '') === String(b ?? '');
const capital = (status: string) => status.charAt(0).toUpperCase() + status.slice(1).replaceAll('_', ' ');

interface CancellationMail {
  /** undefined: the customer. */
  seller?: mongoose.Types.ObjectId;
  data: Omit<CancellationEmailData, 'name'>;
}

const cancellationMails = (order: OrderDoc, kind: string, id: string): CancellationMail[] => {
  const orderCancelled = order.statusHistory.some((e) => e.status === 'cancelled');
  const base = { orderId: String(order._id), orderNumber: order.orderNumber, orderCancelled, total: order.total, refund: null };

  if (kind === 'cancel_asked' || kind === 'cancel_declined') {
    const part = order.fulfillments.find((f) => String(f._id) === id);
    const request = part?.cancelRequest;
    const asked = kind === 'cancel_asked';
    // ShopSphere's own products: admins see the request in their list.
    if (!part || !request || (asked && !part.seller)) return [];
    return [
      {
        ...(asked && { seller: part.seller }),
        data: {
          ...base,
          to: asked ? 'seller' : 'customer',
          event: asked ? 'asked' : 'declined',
          items: stillOrdered(order.items.filter((i) => sameSeller(i.seller, part.seller)), part.status),
          reason: reasonText(request.reason, request.description),
          by: '',
          status: capital(part.status),
          at: asked ? request.at : (request.answeredAt ?? request.at),
          ...(!asked && request.answer && { answer: request.answer }),
        },
      },
    ];
  }

  const c = order.cancellations?.find((x) => String(x._id) === id);
  if (!c) return [];
  const shopOf = (seller: SellerId) => order.fulfillments.find((f) => sameSeller(f.seller, seller))?.shopName || 'The seller';
  const itemsFor = (items: CancellationDoc['items']) => items.map(({ title, image = '', price, quantity }) => ({ title, image, price, quantity }));
  const about = { ...base, reason: reasonText(c.reason, c.description) };
  const customer: CancellationMail = {
    data: {
      ...about,
      to: 'customer',
      event: kind === 'refunded' ? 'refunded' : 'cancelled',
      items: itemsFor(c.items),
      // A request that was accepted is the customer's own wish.
      by: c.role === 'customer' || c.requested ? '' : c.role === 'seller' ? shopOf(c.by) : 'ShopSphere',
      status: order.status === 'cancelled' ? 'Cancelled' : 'Partially cancelled',
      at: kind === 'refunded' ? (c.refund?.updatedAt ?? c.at) : c.at,
      refund: c.refund ? { status: kind === 'refunded' ? 'refunded' : 'pending', amount: c.refund.amount, reference: c.refund.reference ?? '' } : null,
      requested: Boolean(c.requested),
      paymentMethod: order.paymentMethod,
    },
  };
  if (kind === 'refunded') return [customer];

  const sellers = new Map(c.items.flatMap((i) => (i.seller && !i.seller.equals(c.by) ? [[String(i.seller), i.seller] as const] : [])));
  return [
    customer,
    ...[...sellers.values()].map((seller): CancellationMail => ({
      seller,
      data: {
        ...about,
        to: 'seller',
        event: 'cancelled',
        items: itemsFor(c.items.filter((i) => i.seller?.equals(seller))),
        by: c.role === 'customer' ? 'The customer' : 'ShopSphere',
        status: order.fulfillments.some((f) => f.seller?.equals(seller) && f.status === 'cancelled') ? 'Cancelled' : 'Partially cancelled',
        at: c.at,
      },
    })),
  ];
};

const CANCELLATION_EVENTS = ['cancellation', 'refunded', 'cancel_asked', 'cancel_declined'];

// ---------- Returns ----------

const RETURN_EVENTS = ['return_requested', 'return_approved', 'return_rejected', 'return_completed', 'return_refunded'];

const returnReasonText = (r: ReturnDoc) => {
  const label = RETURN_REASON_LABELS[r.reason] ?? r.reason;
  if (!r.description) return label;
  return r.reason === 'other' ? r.description : `${label}: ${r.description}`;
};

/**
 * In-app notifications about a return: the seller of the package (or the admins, for ShopSphere's own products)
 * hears about a request, the customer about every answer, the admins about a refund to send.
 * false when one couldn't be saved: the event is tried again.
 */
const returnNotices = async (order: OrderDoc, kind: string, id: string, key: string) => {
  const r = order.returns?.find((x) => String(x._id) === id);
  if (!r) return true;
  const part = order.fulfillments.find((f) => f._id.equals(r.fulfillment));
  const data: ReturnNoticeData = {
    orderId: String(order._id),
    orderNumber: order.orderNumber,
    items: r.items.map(({ title, image = '', price, quantity }) => ({ title, image, price, quantity })),
    shopName: part?.shopName ?? '',
    reason: returnReasonText(r),
    note: r.history.at(-1)?.note ?? '',
    refund: r.refund?.amount ?? r.amount ?? 0,
  };
  if (kind === 'return_requested') {
    const toShop = r.seller ? await notify(r.seller, key, returnRequestedNotice(data, 'seller')) : await toAdmins(key, returnRequestedNotice(data, 'admin'));
    return (await notify(order.user, key, returnSentNotice(data))) && toShop;
  }
  const status = kind.slice('return_'.length) as 'approved' | 'rejected' | 'completed' | 'refunded';
  const customer = await notify(order.user, key, returnAnswerNotice(data, status));
  if (status === 'completed' && r.refund) return (await toAdmins(key, adminReturnRefundNotice(data))) && customer;
  return customer;
};

// ---------- Admins, and the customer's copy of a request ----------

/** Every admin account that can sign in. */
export const admins = async () => (await User.find({ role: 'admin', isActive: { $ne: false } }).select('_id').lean()).map((u) => u._id);

/** false when it couldn't be saved for every admin: the event is tried again later. */
const toAdmins = async (key: string, notice: Notice | null) => (notice ? (await notifyMany(await admins(), `${key}:admin`, notice)).ok : true);

const about = (order: OrderDoc) => ({ orderId: String(order._id), orderNumber: order.orderNumber });

/** What admins are told about an event; null for the events that are none of their business. */
const adminNotice = (order: OrderDoc, event: string): Notice | null => {
  const [kind, partId, time = 1] = event.split(':');
  if (kind === 'placed') {
    return adminNewOrderNotice({ ...about(order), items: stillOrdered(order.items, 'pending'), total: order.total, paymentMethod: order.paymentMethod, city: order.shippingAddress.city });
  }
  if (kind === 'paid') return adminPaidNotice({ ...about(order), total: order.total });
  const part = partId ? order.fulfillments.find((f) => String(f._id) === partId) : undefined;
  if (!part) return null;
  if (kind === 'cancel_asked' && part.cancelRequest) {
    const items = stillOrdered(order.items.filter((i) => sameSeller(i.seller, part.seller)), part.status);
    return adminCancelRequestNotice({ ...about(order), items, shopName: part.shopName, reason: reasonText(part.cancelRequest.reason, part.cancelRequest.description) });
  }
  if (kind === 'delivery_failed') {
    const step = part.statusHistory.filter((e) => e.status === 'delivery_failed')[Number(time) - 1];
    return step ? adminDeliveryFailedNotice({ ...about(order), shopName: part.shopName, note: step.note ?? '' }) : null;
  }
  return null;
};

/** The customer asked to cancel: their own copy, to know it was sent. */
const requestSentNotice = (order: OrderDoc, partId: string) => {
  const part = order.fulfillments.find((f) => String(f._id) === partId);
  if (!part?.cancelRequest) return null;
  const items = stillOrdered(order.items.filter((i) => sameSeller(i.seller, part.seller)), part.status);
  return cancelRequestSentNotice({ ...about(order), items, shopName: part.shopName, reason: reasonText(part.cancelRequest.reason, part.cancelRequest.description) });
};

// ---------- Sending ----------

/** Template and data for one event, and the notification; null when there is nothing to tell. */
const emailFor = (order: OrderDoc, name: string, event: OrderEvent | FulfillmentEvent) => {
  const [status, partId, time = 1] = event.split(':');
  if (partId) {
    const data = packageEmailData(order, name, status, partId, Number(time));
    return data && { template: 'packageUpdate' as const, data, notice: parcelNotice(data) };
  }
  const data = emailData(order, name, event as OrderEvent);
  return { template: TEMPLATES[event as OrderEvent], data, notice: orderNotice(event as OrderEvent, data) };
};

/** Both are tried, whatever becomes of the first: the event is done when neither is left. */
const both = (onSite: boolean, byEmail: boolean) => onSite && byEmail;

/** Notifies about, and queues the emails for, what happened to an order. Never throws: the order itself is already saved. */
export const queueOrderEmails = async (orderId: mongoose.Types.ObjectId | string) => {
  try {
    const order = (await Order.findById(orderId).select('+pendingEmails').lean()) as unknown as OrderDoc | null;
    if (!order?.pendingEmails?.length) return;
    const reviewed = await reviewReferral(order.user);
    const accountOf = (id: mongoose.Types.ObjectId) =>
      User.findById(id).select('name email').lean() as unknown as Promise<{ name: string; email: string } | null>;
    const user = await accountOf(order.user);
    const ofOrder = { order: order._id, orderNumber: order.orderNumber };

    for (const event of order.pendingEmails) {
      const key = `order:${order._id}:${event}`;
      const [kind, id] = event.split(':');
      // Not reviewed: the events stay, so it is tried again with them.
      let done = true;
      if (RETURN_EVENTS.includes(kind)) {
        // A deleted account has nobody to tell.
        if (user) done = await returnNotices(order, kind, id, key);
      } else if (CANCELLATION_EVENTS.includes(kind)) {
        for (const { seller, data } of cancellationMails(order, kind, id)) {
          const person = seller ? await accountOf(seller) : user;
          const saved =
            !person ||
            both(
              await notify(seller ?? order.user, key, cancellationNotice(data)),
              await queueEmail({
                key: seller ? `${key}:${seller}` : key,
                to: person.email,
                user: seller ?? order.user,
                ...ofOrder,
                template: 'cancellation',
                data: { ...data, name: person.name },
              }),
            );
          done &&= saved;
        }
        if (kind === 'cancel_asked') {
          const copy = requestSentNotice(order, id);
          if (copy && user) done = (await notify(order.user, key, copy)) && done;
        }
      } else {
        // A deleted account has nobody to tell.
        const email = user && emailFor(order, user.name, event as OrderEvent | FulfillmentEvent);
        if (email?.notice) done = await notify(order.user, key, email.notice);
        if (email) {
          const job = { key, to: user.email, user: order.user, ...ofOrder, template: email.template, data: email.data as EmailData<EmailTemplate> };
          done = (await queueEmail(job)) && done;
        }
        if (event === 'placed') {
          for (const { seller, data } of newOrderMails(order, user?.name ?? 'Deleted account')) {
            const person = await accountOf(seller);
            const saved =
              !person ||
              both(
                await notify(seller, key, newOrderNotice(data)),
                await queueEmail({ key: `${key}:${seller}`, to: person.email, user: seller, ...ofOrder, template: 'newOrder', data: { ...data, name: person.name } }),
              );
            done &&= saved;
          }
        }
        // Their customer's cash arrived. By email only for sellers who asked for that.
        if (event === 'paid') {
          for (const { seller, status } of order.fulfillments) {
            if (!seller || status === 'cancelled') continue;
            done = (await tell(seller, key, sellerPaidNotice({ orderId: String(order._id), orderNumber: order.orderNumber }))) && done;
          }
        }
      }
      done = (await toAdmins(key, adminNotice(order, event))) && done;
      if (done && reviewed) await Order.updateOne({ _id: order._id }, { $pull: { pendingEmails: event } }, { timestamps: false });
    }
  } catch (err) {
    console.error('[email] order emails not queued:', (err as Error).message);
  }
};

const GRACE_MS = 60_000;

/** Orders whose emails were never queued, e.g. because the server stopped right after saving. */
export const queueMissedOrderEmails = async () => {
  const orders = await Order.find({ 'pendingEmails.0': { $exists: true }, updatedAt: { $lt: new Date(Date.now() - GRACE_MS) } })
    .select('_id')
    .limit(50)
    .lean();
  for (const { _id } of orders) await queueOrderEmails(_id);
};
