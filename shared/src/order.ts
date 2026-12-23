// /api/v1/orders
import type { CodVerificationState, DeliveryFailureReason } from './codRisk.ts';
import type { CancelRequest, Cancellation, CustomerCancelOption } from './cancellation.ts';
import type { ApiOk, FilterOptions, IsoDate, PaginatedResponse } from './common.ts';
import type { PromoCodeType } from './promoCode.ts';
import type { OrderReturn } from './returns.ts';
import type { ShippingAddress } from './user.ts';

export type OrderStatus = 'placed' | 'shipped' | 'delivered' | 'cancelled';
export type PaymentMethod = 'cod';
export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded';

/**
 * How far one seller's part of an order is. Payment is separate: it belongs to the whole order.
 * 'returned': every delivered item of the part came back (docs/RETURNS.md).
 */
export type FulfillmentStatus =
  | 'pending'
  | 'confirmed'
  | 'processing'
  | 'packed'
  | 'shipped'
  | 'out_for_delivery'
  /** The courier couldn't hand it over. It can be sent again, or ShopSphere cancels it. */
  | 'delivery_failed'
  | 'delivered'
  | 'cancelled'
  | 'returned';

/** One line of the cart, as the browser sends it. Prices always come from the server. */
export interface CartLine {
  productId: string;
  quantity: number;
}

export interface CurrentPrice {
  productId: string;
  price: number;
}

export interface OrderItem {
  /** Product id. */
  product: string;
  title: string;
  brand: string;
  image: string;
  price: number;
  /** How many were ordered. */
  quantity: number;
  /** How many of those were cancelled; all of them when its part is cancelled. */
  cancelledQuantity: number;
  /** How many came back in completed returns. */
  returnedQuantity: number;
  /** The seller's user id; missing on ShopSphere's own products. */
  seller?: string;
  /** Bought at a campaign price: which campaign, and the regular price at that moment. */
  campaign?: OrderItemCampaign;
}

export interface OrderItemCampaign {
  id: string;
  name: string;
  regularPrice: number;
}

export interface StatusEvent {
  status: OrderStatus;
  at: IsoDate;
}

/** How a shipped order travels. Only what the store knows is filled in. */
export interface Shipment {
  courier?: string;
  trackingNumber?: string;
  trackingUrl?: string;
  /** YYYY-MM-DD */
  estimatedDelivery?: string;
}

/**
 * The part of an order that one seller sends, with its own status. An order has one for each seller,
 * and one for ShopSphere's own products. `Order.status` follows from them (docs/SELLER_ORDERS.md).
 */
export interface Fulfillment {
  id: string;
  /** The seller's user id; missing for ShopSphere's own products. */
  seller?: string;
  /** Shop name when the order was placed; '' for ShopSphere's own products. */
  shopName: string;
  status: FulfillmentStatus;
  statusHistory: { status: FulfillmentStatus; at: IsoDate }[];
  /** Without the items that were cancelled one by one. */
  subtotal: number;
  shipment?: Shipment;
  cancelReason?: string;
  /** What the customer can do about it now. */
  customerCancel: CustomerCancelOption;
  cancelRequest?: CancelRequest;
  /** Delivered: the last moment items can be asked to be returned. null otherwise. */
  returnUntil: IsoDate | null;
}

/**
 * The coupon as it was when the order was placed, whatever happens to it later. Its code is `couponCode`, and what it
 * saved is `discount` or, with free delivery, `shippingDiscount`.
 */
export interface OrderCoupon {
  couponId: string;
  type: PromoCodeType;
  /** Percent, or taka for a fixed discount. 0 for free delivery. */
  value: number;
  maxDiscount: number | null;
  /** What the products cost that it was for, in taka. */
  eligibleSubtotal: number;
}

export interface Order {
  id: string;
  orderNumber: string;
  /** User id, or the customer in admin replies (null when the account was deleted). */
  user: string | { id: string; name: string; email: string } | null;
  items: OrderItem[];
  shippingAddress: ShippingAddress;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  /** When the money was received. */
  paidAt?: IsoDate;
  itemsTotal: number;
  shippingFee: number;
  /** Taken off by a coupon, in taka. */
  discount: number;
  couponCode?: string;
  /** Missing without a coupon, and on orders from before this was kept. */
  coupon?: OrderCoupon;
  /** The delivery fee that the coupon saved; `shippingFee` is 0 then. */
  shippingDiscount: number;
  /** The customer's note to the seller. null: none. */
  sellerNote: string | null;
  /** Taken off the total because a part of the order was cancelled before it was paid. */
  cancelledAmount: number;
  /** To be given back, or given back already: the refunds of `cancellations` and `returns` together. */
  refundAmount: number;
  total: number;
  status: OrderStatus;
  statusHistory: StatusEvent[];
  shipment?: Shipment;
  fulfillments: Fulfillment[];
  /** Some of it was cancelled, but not all. */
  partiallyCancelled: boolean;
  /** Oldest first. Orders cancelled before this was kept have none. */
  cancellations: Cancellation[];
  /** Oldest first. */
  returns: OrderReturn[];
  /** Cash on delivery checks (docs/COD_RISK.md): what the customer has to do, if anything. No score. */
  codVerification: { state: CodVerificationState; onHold: boolean };
  createdAt: IsoDate;
  updatedAt: IsoDate;
}

/** POST /orders */
export interface CreateOrderRequest {
  items: CartLine[];
  /** One of the customer's saved addresses. */
  addressId: string;
  paymentMethod: PaymentMethod;
  couponCode?: string;
  /** For every seller in the order, up to 500 characters. */
  sellerNote?: string;
  /** The total the customer saw. If it isn't right any more, the order is refused with PRICE_CHANGED. */
  expectedTotal?: number;
  /** Names this checkout: sending it again returns the same order instead of making another. */
  requestId?: string;
}

/** PATCH /orders/:id/status (admin). Cancelling needs a reason, so it has its own endpoint. */
export interface UpdateOrderStatusRequest {
  /** 'delivery_failed' is about one part, so it needs `fulfillmentId` and a note. */
  status: Exclude<OrderStatus, 'cancelled'> | 'delivery_failed';
  /** Why the delivery failed. Only sellers and admins see it. */
  note?: string;
  /** With 'delivery_failed': the cause. Courier and outside causes never count against the customer. */
  failureReason?: DeliveryFailureReason;
  /** Read when the order is marked as shipped. */
  shipment?: Shipment;
  /** Changes only this part of the order. Left out: every part that isn't that far yet. */
  fulfillmentId?: string;
}

/** PATCH /orders/:id/payment (admin): the cash of a delivered order arrived. */
export interface ConfirmPaymentRequest {
  status: 'paid';
}

/** GET /orders/:id */
export type OrderResponse = ApiOk<{ order: Order }>;

/** POST /orders, PATCH /orders/:id/status, PATCH /orders/:id/payment, and everything about cancelling one */
export type SaveOrderResponse = ApiOk<{ message: string; order: Order }>;

/** GET /orders/my-orders */
export type OrderListResponse = PaginatedResponse<'orders', Order>;

/** Query of GET /orders */
export type AdminOrderQuery = Omit<FilterOptions<OrderStatus>, 'search'>;

/** Orders per status; a status without orders is left out. */
export type OrderCounts = Partial<Record<OrderStatus, number>>;

/** GET /orders (admin) */
export type AdminOrderListResponse = OrderListResponse & { counts: OrderCounts };
