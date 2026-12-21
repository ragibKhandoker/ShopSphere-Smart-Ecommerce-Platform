// Returning delivered items (docs/RETURNS.md)
import type { CancelRole, Refund, RefundStatus } from './cancellation.ts';
import type { ApiOk, IsoDate, PageOptions, PaginatedResponse } from './common.ts';
import type { Order, PaymentStatus } from './order.ts';

export type ReturnReason = 'damaged' | 'defective' | 'wrong_item' | 'not_as_described' | 'size_fit' | 'changed_mind' | 'other';

/**
 * requested → approved → completed (the items came back: refund and stock follow)
 * requested → rejected, or approved → rejected (what came back doesn't qualify).
 */
export type ReturnStatus = 'requested' | 'approved' | 'rejected' | 'completed';

export interface ReturnedItem {
  /** Product id. */
  product: string;
  title: string;
  image: string;
  /** What one cost in the order. */
  price: number;
  quantity: number;
}

export interface ReturnEvent {
  status: ReturnStatus;
  at: IsoDate;
  by: CancelRole;
  /** What the seller or ShopSphere said. */
  note: string;
}

/** One return of items from one package. Items and quantities never change; its status moves on. */
export interface OrderReturn {
  id: string;
  /** The package the items came in. */
  fulfillmentId: string;
  /** '' for ShopSphere's own products. */
  shopName: string;
  at: IsoDate;
  reason: ReturnReason;
  /** '' when nothing was added. */
  description: string;
  items: ReturnedItem[];
  status: ReturnStatus;
  history: ReturnEvent[];
  /** What the customer gets back: the items less their share of the coupon. Set when it is completed. */
  amount: number;
  /** null until the items came back. */
  refund: Refund | null;
  /** The items went back in stock (the seller can keep a damaged one out). */
  restocked: boolean;
}

/** POST /orders/:id/returns */
export interface RequestReturnRequest {
  fulfillmentId: string;
  items: { productId: string; quantity: number }[];
  reason: ReturnReason;
  /** Needed with the reason 'other'. */
  description?: string;
  /** Names this request: sending it again changes nothing. */
  requestId?: string;
}

/**
 * PATCH /seller/orders/:id/returns/:returnId and PATCH /admin/orders/:id/returns/:returnId
 * approve: the customer may send them back. reject: needs a note. complete: they came back.
 */
export interface AnswerReturnRequest {
  decision: 'approve' | 'reject' | 'complete';
  note?: string;
  /** With complete: put the items back in stock (default true). */
  restock?: boolean;
}

/** PATCH /admin/orders/:id/returns/:returnId/refund */
export interface UpdateReturnRefundRequest {
  status: Exclude<RefundStatus, 'pending'>;
  reference?: string;
}

/** A return as a seller sees it: their own package only, without what ShopSphere pays back. */
export type SellerReturn = Omit<OrderReturn, 'refund'> & { refundStatus: RefundStatus | null };

/** A return with the order it belongs to (admin list). */
export interface ReturnRecord extends OrderReturn {
  order: { id: string; orderNumber: string; paymentStatus: PaymentStatus };
  customerName: string;
}

/** Query of GET /admin/returns */
export interface ReturnQuery extends PageOptions {
  status?: ReturnStatus | 'all';
}

/** GET /admin/returns. `open` counts requested and approved ones, whatever the filter. */
export type ReturnListResponse = PaginatedResponse<'returns', ReturnRecord> & { open: number };

/** POST /orders/:id/returns and the answers to it */
export type SaveReturnResponse = ApiOk<{ message: string; order: Order }>;
