// Labels and helpers shared by the order pages of customers, sellers and admins.
import type { Fulfillment, FulfillmentStatus, Order, OrderItem, OrderStatus, PaymentMethod, PaymentStatus } from '../types/order.ts';

/** What an admin can move an order, or a part of it, to. */
export type AdminStep = 'shipped' | 'delivered' | 'delivery_failed';

export const STATUS_LABELS: Record<OrderStatus, string> = {
  placed: 'Placed',
  shipped: 'Shipped',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

/** Same rules as the backend (models/Order.ts): what an admin may move each status to. Cancelling: utils/cancellation.ts. */
export const NEXT_STATUSES: Record<OrderStatus, AdminStep[]> = {
  placed: ['shipped'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
};

/** One seller's part of an order, in the order of the steps. */
export const FULFILLMENT_LABELS: Record<FulfillmentStatus, string> = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  processing: 'Processing',
  packed: 'Packed',
  shipped: 'Shipped',
  out_for_delivery: 'Out for delivery',
  delivery_failed: 'Delivery failed',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
  returned: 'Returned',
};
export const FULFILLMENT_STATUSES = Object.keys(FULFILLMENT_LABELS) as FulfillmentStatus[];

/** What an admin may move one part to. Same rules as the backend (ADMIN_NEXT in models/Order.ts). */
export const nextForPart = (status: FulfillmentStatus): AdminStep[] => {
  if (status === 'delivered' || status === 'cancelled' || status === 'returned') return [];
  return isOnTheWay(status) ? ['delivered', 'delivery_failed'] : ['shipped'];
};

export const isOnTheWay = (status: FulfillmentStatus) => status === 'shipped' || status === 'out_for_delivery';

/** The part of an order that is sent as a whole, when its own steps say more than the order's status. */
export const onlySellerPart = ({ fulfillments: [part, ...others] }: Pick<Order, 'fulfillments'>) =>
  !others.length && (part?.seller || part?.status === 'delivery_failed') ? part : null;

/** The lines that belong to one part. */
export const itemsOf = (order: Pick<Order, 'items'>, part: Fulfillment) => order.items.filter((i) => i.seller === part.seller);

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cod: 'Cash on Delivery',
};

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  pending: 'Pay when delivered',
  paid: 'Paid',
  failed: 'Payment failed',
  refunded: 'Refunded',
};

/** A short sentence about where the order is, for cards and headers. */
export const statusMessage = (order: Pick<Order, 'status' | 'partiallyCancelled'>) =>
  order.partiallyCancelled && order.status === 'placed'
    ? 'Some items were cancelled. We’re preparing the rest.'
    : ({
    placed: 'We’ve received your order and are preparing it.',
    shipped: 'Your order is on its way.',
    delivered: 'Your order has been delivered.',
    cancelled: 'This order was cancelled.',
  })[order.status];

/** The same for an order that one seller sends. */
export const FULFILLMENT_MESSAGES: Record<FulfillmentStatus, string> = {
  pending: 'We’ve received your order. The seller will confirm it soon.',
  confirmed: 'The seller has confirmed your order.',
  processing: 'The seller is getting your order ready.',
  packed: 'Your order is packed and waits for the courier.',
  shipped: 'Your order is on its way.',
  out_for_delivery: 'Your order is out for delivery.',
  delivery_failed: 'The courier couldn’t hand over your parcel. It will be sent again, or we’ll contact you.',
  delivered: 'Your order has been delivered.',
  cancelled: 'This order was cancelled.',
  returned: 'This order was returned.',
};

/** How many of a line are still to come; of a line that is cancelled altogether, how many were ordered. */
export const unitsOf = (i: Pick<OrderItem, 'quantity' | 'cancelledQuantity'>) => i.quantity - i.cancelledQuantity || i.quantity;

/** Without what was cancelled, unless everything was. */
export const itemCount = (order: Pick<Order, 'items'>) => {
  const left = order.items.reduce((n, i) => n + i.quantity - i.cancelledQuantity, 0);
  return left || order.items.reduce((n, i) => n + i.quantity, 0);
};

export const formatDate = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

/** When the order reached `status`, if it has. */
export const reachedAt = (order: Pick<Order, 'statusHistory'>, status: OrderStatus) =>
  order.statusHistory.find((e) => e.status === status)?.at;
