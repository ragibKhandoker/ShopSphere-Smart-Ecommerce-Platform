// /api/orders
import type { ApiOk, FilterOptions, IsoDate, PaginatedResponse } from './common.ts';
import type { ShippingAddress } from './user.ts';

export type OrderStatus = 'placed' | 'shipped' | 'delivered' | 'cancelled';
export type PaymentMethod = 'cod';
export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'refunded';

/**
 * How far one seller's part of an order is. Payment is separate: it belongs to the whole order.
 * Nothing leads to 'returned' yet: it is there for a future return flow.
 */
export type FulfillmentStatus =
  | 'pending'
  | 'confirmed'
  | 'processing'
  | 'packed'
  | 'shipped'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled'
  | 'returned';

/** One line of the cart, as the browser sends it. Prices always come from the server. */
export interface CartLine {
  productId: string;
  quantity: number;
}

export interface OrderItem {
  /** Product id. */
  product: string;
  title: string;
  brand: string;
  image: string;
  price: number;
  quantity: number;
  /** The seller's user id; missing on ShopSphere's own products. */
  seller?: string;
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
  subtotal: number;
  shipment?: Shipment;
  cancelReason?: string;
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
  /** Taken off the total because a part of the order was cancelled before it was paid. */
  cancelledAmount: number;
  total: number;
  status: OrderStatus;
  statusHistory: StatusEvent[];
  shipment?: Shipment;
  fulfillments: Fulfillment[];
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
  /** Names this checkout: sending it again returns the same order instead of making another. */
  requestId?: string;
}

/** PATCH /orders/:id/status (admin) */
export interface UpdateOrderStatusRequest {
  status: OrderStatus;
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

/** POST /orders, PATCH /orders/:id/status and PATCH /orders/:id/payment */
export type SaveOrderResponse = ApiOk<{ message: string; order: Order }>;

/** GET /orders/my-orders */
export type OrderListResponse = PaginatedResponse<'orders', Order>;

/** Query of GET /orders */
export type AdminOrderQuery = Omit<FilterOptions<OrderStatus>, 'search'>;

/** Orders per status; a status without orders is left out. */
export type OrderCounts = Partial<Record<OrderStatus, number>>;

/** GET /orders (admin) */
export type AdminOrderListResponse = OrderListResponse & { counts: OrderCounts };
