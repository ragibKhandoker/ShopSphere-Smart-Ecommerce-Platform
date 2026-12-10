// Labels and helpers shared by the customer order pages and the admin orders page.
import type { Order, OrderStatus, PaymentMethod, PaymentStatus } from '../types/order.ts';

export const STATUS_LABELS: Record<OrderStatus, string> = {
  placed: 'Placed',
  shipped: 'Shipped',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

/** Same rules as the backend (models/Order.ts): what an admin may move each status to. */
export const NEXT_STATUSES: Record<OrderStatus, OrderStatus[]> = {
  placed: ['shipped', 'cancelled'],
  shipped: ['delivered', 'cancelled'],
  delivered: [],
  cancelled: [],
};

export const PAYMENT_LABELS: Record<PaymentMethod, string> = {
  cod: 'Cash on Delivery',
};

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  pending: 'Pay when delivered',
  paid: 'Paid',
  refunded: 'Refunded',
};

/** A short sentence about where the order is, for cards and headers. */
export const statusMessage = (order: Pick<Order, 'status'>) =>
  ({
    placed: 'We’ve received your order and are preparing it.',
    shipped: 'Your order is on its way.',
    delivered: 'Your order has been delivered.',
    cancelled: 'This order was cancelled.',
  })[order.status];

export const itemCount = (order: Pick<Order, 'items'>) => order.items.reduce((n, i) => n + i.quantity, 0);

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
