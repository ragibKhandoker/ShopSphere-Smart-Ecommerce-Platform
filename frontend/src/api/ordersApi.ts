// Order calls (/api/orders). All protected: `request` sends the access token.
import type {
  AdminOrderListResponse,
  AdminOrderQuery,
  CreateOrderRequest,
  OrderListResponse,
  OrderResponse,
  OrderStatus,
  SaveOrderResponse,
  Shipment,
  UpdateOrderStatusRequest,
} from '@shopsphere/shared';
import { request, send } from './client.ts';

const query = (params: AdminOrderQuery) => {
  const q = new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => [k, String(v)]),
  ).toString();
  return q ? `?${q}` : '';
};

export const ordersApi = {
  place: (data: CreateOrderRequest) => send<SaveOrderResponse>('POST', '/orders', data),

  /** The signed-in customer's orders, newest first. */
  mine: (page = 1, limit = 10) => request<OrderListResponse>(`/orders/my-orders${query({ page, limit })}`),

  get: (id: string) => request<OrderResponse>(`/orders/${encodeURIComponent(id)}`),

  // ---------- Admin ----------
  all: (params: AdminOrderQuery = {}) => request<AdminOrderListResponse>(`/orders${query(params)}`),

  setStatus: (id: string, status: OrderStatus, shipment?: Shipment) =>
    send<SaveOrderResponse>('PATCH', `/orders/${encodeURIComponent(id)}/status`, { status, shipment } satisfies UpdateOrderStatusRequest),
};
