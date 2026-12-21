// Returns of delivered items (docs/RETURNS.md): labels, and what a customer can still send back.
import type { Fulfillment, Order, OrderItem } from '../types/order.ts';
import type { OrderReturn, ReturnReason, ReturnStatus, SellerReturn } from '../types/returns.ts';

export const RETURN_REASONS: ReturnReason[] = ['damaged', 'defective', 'wrong_item', 'not_as_described', 'size_fit', 'changed_mind', 'other'];

/** The same words as the backend (RETURN_REASON_LABELS in models/Order.ts). */
export const RETURN_REASON_LABELS: Record<ReturnReason, string> = {
  damaged: 'Arrived damaged',
  defective: 'Defective or not working',
  wrong_item: 'Wrong item delivered',
  not_as_described: 'Not as described',
  size_fit: 'Size or fit issue',
  changed_mind: 'Changed my mind',
  other: 'Other',
};

export const RETURN_STATUS_LABELS: Record<ReturnStatus, string> = {
  requested: 'Waiting for an answer',
  approved: 'Approved: send it back',
  rejected: 'Rejected',
  completed: 'Returned',
};

/** Requests that aren't answered for good yet. */
export const isOpenReturn = (r: Pick<OrderReturn, 'status'>) => r.status === 'requested' || r.status === 'approved';

/** A product of a package that can be sent back, for the dialog. */
export interface ReturnLine {
  productId: string;
  title: string;
  image: string;
  price: number;
  /** Delivered, not cancelled or returned, and not in an open return. */
  left: number;
}

const kept = (item: OrderItem) => item.quantity - item.cancelledQuantity - (item.returnedQuantity ?? 0);

/** What of one delivered package the customer can still send back. */
export const returnLines = (order: Order, part: Fulfillment): ReturnLine[] => {
  const asked = new Map<string, number>();
  for (const r of order.returns ?? [])
    if (r.fulfillmentId === part.id && isOpenReturn(r)) for (const i of r.items) asked.set(i.product, (asked.get(i.product) ?? 0) + i.quantity);
  return order.items
    .filter((i) => (i.seller ?? null) === (part.seller ?? null))
    .map((i) => ({ productId: i.product, title: i.title, image: i.image, price: i.price, left: kept(i) - (asked.get(i.product) ?? 0) }))
    .filter((l) => l.left > 0);
};

/** Delivered packages still inside their return window, with something left to send back. */
export const returnableParts = (order: Order, now = Date.now()) =>
  order.fulfillments.filter((f) => f.status === 'delivered' && f.returnUntil && Date.parse(f.returnUntil) > now && returnLines(order, f).length > 0);

export const refundStatusOf = (r: OrderReturn | SellerReturn) => ('refund' in r ? (r.refund?.status ?? null) : r.refundStatus);
