// Shapes of the order data returned by /api/orders (see backend models/Order.ts).

export type OrderStatus = 'placed' | 'shipped' | 'delivered' | 'cancelled';
export type PaymentMethod = 'cod';
export type PaymentStatus = 'pending' | 'paid' | 'refunded';

export interface OrderItem {
  product: string;
  title: string;
  brand: string;
  image: string;
  price: number;
  quantity: number;
}

export interface ShippingAddress {
  fullName: string;
  phone: string;
  street: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}

export interface StatusEvent {
  status: OrderStatus;
  at: string;
}

/** How a shipped order travels. Only what the store knows is filled in. */
export interface Shipment {
  courier?: string;
  trackingNumber?: string;
  trackingUrl?: string;
  /** YYYY-MM-DD */
  estimatedDelivery?: string;
}

export interface Order {
  id: string;
  orderNumber: string;
  /** User id, or { name, email } in admin responses. */
  user: string | { _id: string; name: string; email: string };
  items: OrderItem[];
  shippingAddress: ShippingAddress;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  itemsTotal: number;
  shippingFee: number;
  /** Taken off by a coupon, in taka. */
  discount: number;
  couponCode?: string;
  total: number;
  status: OrderStatus;
  statusHistory: StatusEvent[];
  shipment?: Shipment;
  createdAt: string;
  updatedAt: string;
}

export interface OrderPage {
  orders: Order[];
  total: number;
  page: number;
  pages: number;
}

export interface PlaceOrderInput {
  items: { productId: string; quantity: number }[];
  addressId: string;
  paymentMethod: PaymentMethod;
  couponCode?: string;
  /** Names this checkout: sending it again returns the same order instead of making another. */
  requestId?: string;
}
