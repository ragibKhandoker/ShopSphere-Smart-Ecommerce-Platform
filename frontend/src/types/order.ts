// Orders: from the API contract (shared/src/order.ts and user.ts), under the names this app uses.
import type { OrderListResponse } from '@shopsphere/shared';

export type {
  CreateOrderRequest as PlaceOrderInput,
  Fulfillment,
  FulfillmentStatus,
  Order,
  OrderItem,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  Shipment,
  ShippingAddress,
  StatusEvent,
} from '@shopsphere/shared';

/** One page of orders. */
export type OrderPage = Omit<OrderListResponse, 'success'>;
