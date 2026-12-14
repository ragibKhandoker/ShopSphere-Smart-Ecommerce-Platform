// Cancelling: the reasons of each role, and what can be cancelled. The rules are the backend's
// (models/Order.ts); here they only decide what is offered. The server checks everything again.
import type { CancelReason, CancelRole, RefundStatus } from '../types/cancellation.ts';
import type { FulfillmentStatus, Order } from '../types/order.ts';
import type { SellerOrder } from '../types/seller.ts';

export const REASON_LABELS: Record<CancelReason, string> = {
  changed_mind: 'Changed my mind',
  ordered_by_mistake: 'Ordered by mistake',
  found_better_price: 'Found a better price',
  delivery_too_slow: 'Delivery taking too long',
  wrong_product: 'Wrong product ordered',
  out_of_stock: 'Product out of stock',
  unavailable: 'Product unavailable',
  pricing_error: 'Pricing or listing error',
  unable_to_fulfil: 'Unable to fulfill order',
  fraud: 'Fraudulent order',
  payment_issue: 'Payment issue',
  policy_violation: 'Policy violation',
  customer_request: 'Customer request',
  seller_dispute: 'Seller dispute',
  delivery_issue: 'Delivery issue',
  other: 'Other',
};

export const REASONS = {
  customer: ['changed_mind', 'ordered_by_mistake', 'found_better_price', 'delivery_too_slow', 'wrong_product', 'payment_issue', 'other'],
  seller: ['out_of_stock', 'unavailable', 'pricing_error', 'unable_to_fulfil', 'other'],
  admin: ['fraud', 'payment_issue', 'policy_violation', 'customer_request', 'seller_dispute', 'unavailable', 'delivery_issue', 'other'],
} as const satisfies Record<CancelRole, readonly CancelReason[]>;

export type ReasonOf<R extends CancelRole> = (typeof REASONS)[R][number];

export const REFUND_LABELS: Record<RefundStatus, string> = {
  pending: 'Refund pending',
  processing: 'Refund processing',
  refunded: 'Refunded',
  failed: 'Refund failed',
};

/** What an admin can record next. Same rules as the backend (REFUND_NEXT in services/cancellations.ts). */
export const NEXT_REFUND: Record<RefundStatus, Exclude<RefundStatus, 'pending'>[]> = {
  pending: ['processing', 'refunded', 'failed'],
  processing: ['refunded', 'failed'],
  failed: ['processing', 'refunded'],
  refunded: [],
};

/** A product that can be cancelled, for the dialog. */
export interface CancelLine {
  productId: string;
  title: string;
  image: string;
  price: number;
  /** How many aren't cancelled yet. */
  left: number;
  /** Its seller, when the order has several. */
  shopName?: string;
  /** Already shipped or delivered: only an admin, as an exception. */
  late?: FulfillmentStatus;
}

const left = (i: { quantity: number; cancelledQuantity: number }) => i.quantity - i.cancelledQuantity;

const linesOf = (order: Order, can: (status: FulfillmentStatus) => boolean, isLate: (status: FulfillmentStatus) => boolean): CancelLine[] =>
  order.items.flatMap((i) => {
    const part = order.fulfillments.find((f) => f.seller === i.seller);
    if (!part || !left(i) || !can(part.status)) return [];
    return [
      {
        productId: i.product,
        title: i.title,
        image: i.image,
        price: i.price,
        left: left(i),
        ...(order.fulfillments.length > 1 && { shopName: part.shopName || 'ShopSphere' }),
        ...(isLate(part.status) && { late: part.status }),
      },
    ];
  });

/** What the customer can cancel at once. */
export const customerLines = (order: Order) => {
  const free = new Set(order.fulfillments.filter((f) => f.customerCancel === 'cancel').map((f) => f.status));
  return linesOf(order, (s) => free.has(s), () => false);
};

const LATE: FulfillmentStatus[] = ['shipped', 'out_for_delivery', 'delivered'];
/** What an admin can cancel, of one part or of the whole order. Shipped and delivered items are marked. */
export const adminLines = (order: Order, partId?: string) => {
  const part = order.fulfillments.find((f) => f.id === partId);
  const items = part ? order.items.filter((i) => i.seller === part.seller) : order.items;
  return linesOf({ ...order, items }, (s) => s !== 'cancelled' && s !== 'returned', (s) => LATE.includes(s));
};

export const sellerLines = (order: SellerOrder): CancelLine[] =>
  order.items.filter(left).map((i) => ({ productId: i.productId, title: i.title, image: i.image, price: i.price, left: left(i) }));
