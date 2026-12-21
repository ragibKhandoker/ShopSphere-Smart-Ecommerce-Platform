// Cancelling orders, and the stock movements that follow (docs/CANCELLATIONS.md)
import type { ApiOk, IsoDate, PageOptions, PaginatedResponse } from './common.ts';
import type { FulfillmentStatus, Order, OrderStatus } from './order.ts';

export type CancelRole = 'customer' | 'seller' | 'admin';

export type CustomerCancelReason =
  | 'changed_mind'
  | 'ordered_by_mistake'
  | 'found_better_price'
  | 'delivery_too_slow'
  | 'wrong_product'
  | 'payment_issue'
  | 'other';
export type SellerCancelReason = 'out_of_stock' | 'unavailable' | 'pricing_error' | 'unable_to_fulfil' | 'other';
export type AdminCancelReason =
  | 'fraud'
  | 'payment_issue'
  | 'policy_violation'
  | 'customer_request'
  | 'seller_dispute'
  | 'unavailable'
  | 'delivery_issue'
  | 'other';
export type CancelReason = CustomerCancelReason | SellerCancelReason | AdminCancelReason;

/** Money that was paid for something that is cancelled. Never 'refunded' before the money was really sent. */
export type RefundStatus = 'pending' | 'processing' | 'refunded' | 'failed';

export interface Refund {
  status: RefundStatus;
  amount: number;
  updatedAt: IsoDate;
  /** The number of the transfer, when there is one. */
  reference: string;
}

export interface CancelledItem {
  /** Product id. */
  product: string;
  title: string;
  image: string;
  price: number;
  /** How many were cancelled. */
  quantity: number;
  /** Of the part it belongs to, just before. */
  previousStatus: FulfillmentStatus;
}

/** One time that something of an order was cancelled. Never changed afterwards, except for the refund. */
export interface Cancellation {
  id: string;
  at: IsoDate;
  by: CancelRole;
  reason: CancelReason;
  /** '' when nothing was added. */
  description: string;
  /** 'order': nothing of the order was left. */
  type: 'order' | 'items';
  /** The customer asked for it, and the seller or ShopSphere agreed. */
  requested: boolean;
  /** An admin went beyond the normal rules. */
  override: boolean;
  items: CancelledItem[];
  /** Of the whole order, before and after. null for those from before this was kept. */
  orderStatus: { from: OrderStatus; to: OrderStatus } | null;
  /** What the customer doesn't pay, or gets back. */
  amount: number;
  /** null: nothing was paid, so nothing has to be given back. */
  refund: Refund | null;
  /** null for the moment it takes to put the items back in stock. */
  stockRestoredAt: IsoDate | null;
}

/** A customer's wish to cancel a part that is already being prepared. One for each part. */
export interface CancelRequest {
  status: 'open' | 'accepted' | 'declined';
  reason: CustomerCancelReason;
  description: string;
  at: IsoDate;
  /** What the seller or ShopSphere said to it. */
  answer: string;
  answeredAt: IsoDate | null;
}

/** What the customer can do about a part: cancel it, ask for it, or neither. */
export type CustomerCancelOption = 'cancel' | 'request' | 'none';

interface CancelOrderBase {
  /** What to cancel. Left out: everything that isn't cancelled yet. */
  items?: { productId: string; quantity: number }[];
  /** Needed with the reason 'other'. */
  description?: string;
  /** Names this cancellation: sending it again changes nothing and gives the same answer. */
  requestId?: string;
}

/** POST /orders/:id/cancel */
export interface CancelOrderRequest extends CancelOrderBase {
  reason: CustomerCancelReason;
}

/** POST /seller/orders/:id/cancel */
export interface CancelSellerOrderRequest extends CancelOrderBase {
  reason: SellerCancelReason;
}

/** POST /admin/orders/:id/cancel */
export interface AdminCancelOrderRequest extends CancelOrderBase {
  reason: AdminCancelReason;
  /** Also what is shipped or delivered. Needs a description; delivered items must be named in `items`. */
  override?: boolean;
}

/** POST /orders/:id/cancellation-requests */
export interface AskToCancelRequest {
  fulfillmentId: string;
  reason: CustomerCancelReason;
  description?: string;
}

/** POST /seller/orders/:id/cancellation-request; admins also send `fulfillmentId` */
export interface AnswerCancelRequest {
  decision: 'accept' | 'decline';
  /** The customer sees it. Needed to decline. */
  answer?: string;
}
export interface AdminAnswerCancelRequest extends AnswerCancelRequest {
  fulfillmentId: string;
}

/** PATCH /admin/orders/:id/cancellations/:cancellationId/refund */
export interface UpdateRefundRequest {
  status: Exclude<RefundStatus, 'pending'>;
  reference?: string;
}

/** GET /orders/:id/cancellation-history */
export type CancellationHistoryResponse = ApiOk<{ cancellations: Cancellation[] }>;

/** A cancellation, with the order it belongs to. */
export interface OrderCancellation extends Cancellation {
  order: { id: string; orderNumber: string; status: OrderStatus; paymentStatus: Order['paymentStatus'] };
}

/** GET /orders/my-cancellations: everything that was cancelled in the customer's own orders, newest first. */
export type MyCancellationsResponse = PaginatedResponse<'cancellations', OrderCancellation>;

// ---------- Admin ----------

export interface CancellationRecord extends OrderCancellation {
  customerName: string;
  /** Who cancelled; '' when the account was deleted. */
  byName: string;
  shops: string[];
}

/** Query of GET /admin/cancellations */
export interface CancellationQuery extends PageOptions {
  by?: CancelRole | 'all';
  /** 'any': only those with a refund. */
  refund?: RefundStatus | 'any' | 'all';
  /** 'order': nothing was left of the order. 'items': some of it went on. */
  type?: Cancellation['type'] | 'all';
  /** Days in Bangladesh on which it was cancelled, YYYY-MM-DD, both included. */
  from?: string;
  to?: string;
  /** Order number, product, shop, or the customer's name or email address. */
  search?: string;
}

/** GET /admin/cancellations. `openRequests` and `openRefunds` are totals, whatever the filters. */
export type CancellationListResponse = PaginatedResponse<'cancellations', CancellationRecord> & { openRequests: number; openRefunds: number };

export interface CancelRequestRecord extends CancelRequest {
  order: CancellationRecord['order'];
  customerName: string;
  fulfillmentId: string;
  /** '' for ShopSphere's own products. */
  shopName: string;
  /** Of the part. */
  partStatus: FulfillmentStatus;
  items: { title: string; quantity: number }[];
}

/** Query of GET /admin/cancellation-requests */
export interface CancelRequestQuery extends PageOptions {
  status?: CancelRequest['status'] | 'all';
}

/** GET /admin/cancellation-requests */
export type CancelRequestListResponse = PaginatedResponse<'requests', CancelRequestRecord>;

// ---------- Stock movements ----------

export type InventoryTransactionType = 'STOCK_DEDUCTED' | 'STOCK_RESTORED';

export interface InventoryTransaction {
  id: string;
  type: InventoryTransactionType;
  reason: 'ORDER_PLACED' | 'ORDER_CANCELLED' | 'ORDER_RETURNED';
  product: string;
  title: string;
  order: string;
  orderNumber: string;
  quantity: number;
  /** null when it couldn't be known, because the server stopped halfway. */
  previousStock: number | null;
  newStock: number | null;
  at: IsoDate;
}

/** Query of GET /seller/inventory/transactions and GET /admin/inventory/transactions */
export interface InventoryTransactionQuery extends PageOptions {
  type?: InventoryTransactionType | 'all';
  /** Order number or product. */
  search?: string;
}

/** GET /seller/inventory/transactions and GET /admin/inventory/transactions */
export type InventoryTransactionListResponse = PaginatedResponse<'transactions', InventoryTransaction>;
