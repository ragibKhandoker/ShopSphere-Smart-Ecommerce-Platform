import type { FulfillmentStatus } from '@shopsphere/shared';
import type mongoose from 'mongoose';
import Order, { type FulfillmentEvent, type OrderEvent } from '../models/Order.ts';
import User from '../models/User.js';
import type { EmailData, EmailTemplate } from '../views/emails/index.ts';
import type { OrderEmailData, Shipment } from '../views/emails/orderEmails.ts';
import { queueEmail } from './emailService.ts';

// Emails about an order.
//
// Whoever changes an order writes the event to `pendingEmails` in the same database write, so the
// change and the wish to email about it are saved together or not at all. queueOrderEmails() then turns
// the events into email jobs. If the server stops in between, queueMissedOrderEmails() does it later.
//
// 'paid' must only be added where the server itself knows that the money arrived: today when an admin
// marks a cash on delivery order as delivered or confirms its payment, later in the verified callback of
// a payment gateway.
//
// An event is about the whole order ('shipped'), or about the part of one seller ('shipped:<part id>').

interface OrderDoc {
  _id: mongoose.Types.ObjectId;
  user: mongoose.Types.ObjectId;
  orderNumber: string;
  createdAt: Date;
  items: (OrderEmailData['items'][number] & { seller?: mongoose.Types.ObjectId })[];
  shippingAddress: OrderEmailData['shippingAddress'];
  paymentMethod: string;
  paymentStatus: string;
  paidAt?: Date;
  itemsTotal: number;
  shippingFee: number;
  discount?: number;
  couponCode?: string;
  total: number;
  shipment?: Shipment;
  statusHistory: { status: string; at: Date }[];
  fulfillments: {
    _id: mongoose.Types.ObjectId;
    seller?: mongoose.Types.ObjectId;
    shopName: string;
    statusHistory: { status: FulfillmentStatus; at: Date }[];
    shipment?: Shipment;
    cancelReason?: string;
  }[];
  pendingEmails?: (OrderEvent | FulfillmentEvent)[];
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
  total: order.total,
  paymentMethod: order.paymentMethod,
  shippingAddress: order.shippingAddress,
  ...(order.shipment && { shipment: order.shipment }),
  paid: order.paymentStatus === 'paid',
  at: (event === 'paid' ? order.paidAt : order.statusHistory.find((e) => e.status === event)?.at) ?? order.createdAt,
  status: event,
});

/** null when the order has no such part, or it never had that status. */
const packageEmailData = (order: OrderDoc, name: string, status: string, partId: string) => {
  const part = order.fulfillments.find((f) => String(f._id) === partId);
  const step = part?.statusHistory.findIndex((e) => e.status === status) ?? -1;
  if (!part || step < 0) return null;
  const items = order.items.filter((i) => String(i.seller ?? '') === String(part.seller ?? ''));
  return {
    ...emailData(order, name, 'placed'),
    items: items.map(({ title, image, price, quantity }) => ({ title, image, price, quantity })),
    shopName: part.shopName,
    previousStatus: part.statusHistory[step - 1]?.status ?? null,
    status: part.statusHistory[step].status,
    at: part.statusHistory[step].at,
    partOfOrder: order.fulfillments.length > 1,
    ...(part.shipment && { shipment: part.shipment }),
    ...(part.cancelReason && { cancelReason: part.cancelReason }),
    orderCancelled: order.statusHistory.some((e) => e.status === 'cancelled'),
  };
};

/** Template and data for one event; null when there is nothing to tell. */
const emailFor = (order: OrderDoc, name: string, event: OrderEvent | FulfillmentEvent) => {
  const [status, partId] = event.split(':');
  if (partId) {
    const data = packageEmailData(order, name, status, partId);
    return data && { template: 'packageUpdate' as const, data };
  }
  return { template: TEMPLATES[event as OrderEvent], data: emailData(order, name, event as OrderEvent) };
};

/** Queues the emails an order is waiting for. Never throws: the order itself is already saved. */
export const queueOrderEmails = async (orderId: mongoose.Types.ObjectId | string) => {
  try {
    const order = (await Order.findById(orderId).select('+pendingEmails').lean()) as unknown as OrderDoc | null;
    if (!order?.pendingEmails?.length) return;
    const user = (await User.findById(order.user).select('name email').lean()) as { name: string; email: string } | null;

    for (const event of order.pendingEmails) {
      // A deleted account has nobody to tell.
      const email = user && emailFor(order, user.name, event);
      const done =
        !email ||
        (await queueEmail({
          key: `order:${order._id}:${event}`,
          to: user.email,
          template: email.template,
          data: email.data as EmailData<EmailTemplate>,
        }));
      if (done) await Order.updateOne({ _id: order._id }, { $pull: { pendingEmails: event } }, { timestamps: false });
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
