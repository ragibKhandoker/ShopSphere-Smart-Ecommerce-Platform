import type mongoose from 'mongoose';
import Order, { type OrderEvent } from '../models/Order.ts';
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
// marks a cash on delivery order as delivered, later in the verified callback of a payment gateway.

interface OrderDoc {
  _id: mongoose.Types.ObjectId;
  user: mongoose.Types.ObjectId;
  orderNumber: string;
  createdAt: Date;
  items: OrderEmailData['items'];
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
  pendingEmails?: OrderEvent[];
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

/** Queues the emails an order is waiting for. Never throws: the order itself is already saved. */
export const queueOrderEmails = async (orderId: mongoose.Types.ObjectId | string) => {
  try {
    const order = (await Order.findById(orderId).select('+pendingEmails').lean()) as unknown as OrderDoc | null;
    if (!order?.pendingEmails?.length) return;
    const user = (await User.findById(order.user).select('name email').lean()) as { name: string; email: string } | null;

    for (const event of order.pendingEmails) {
      // A deleted account has nobody to tell.
      const done =
        !user ||
        (await queueEmail({
          key: `order:${order._id}:${event}`,
          to: user.email,
          template: TEMPLATES[event],
          data: emailData(order, user.name, event) as EmailData<EmailTemplate>,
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
