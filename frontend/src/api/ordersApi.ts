// Order calls (/api/v1/orders). All protected: `request` sends the access token.
import type {
  AdminOrderListResponse,
  AdminOrderQuery,
  AskToCancelRequest,
  CancelOrderRequest,
  ConfirmPaymentRequest,
  CreateOrderRequest,
  MyCancellationsResponse,
  OrderListResponse,
  OrderResponse,
  RequestReturnRequest,
  SaveOrderResponse,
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

  /** What was cancelled in them, newest first. */
  myCancellations: (page = 1, limit = 10) => request<MyCancellationsResponse>(`/orders/my-cancellations${query({ page, limit })}`),

  get: (id: string) => request<OrderResponse>(`/orders/${encodeURIComponent(id)}`),

  /** Everything that can still be cancelled, or only `items`. */
  cancel: (id: string, data: CancelOrderRequest) => send<SaveOrderResponse>('POST', `/orders/${encodeURIComponent(id)}/cancel`, data),

  /** For a part that the seller is already preparing. */
  askToCancel: (id: string, data: AskToCancelRequest) =>
    send<SaveOrderResponse>('POST', `/orders/${encodeURIComponent(id)}/cancellation-requests`, data),

  /** Send delivered items of one package back (docs/RETURNS.md). */
  requestReturn: (id: string, data: RequestReturnRequest) => send<SaveOrderResponse>('POST', `/orders/${encodeURIComponent(id)}/returns`, data),

  // ---------- Admin ----------
  all: (params: AdminOrderQuery = {}) => request<AdminOrderListResponse>(`/orders${query(params)}`),

  /** With `fulfillmentId` only that part of the order changes. */
  setStatus: (id: string, data: UpdateOrderStatusRequest) =>
    send<SaveOrderResponse>('PATCH', `/orders/${encodeURIComponent(id)}/status`, data),

  /** The cash of a delivered order arrived. */
  confirmPayment: (id: string) =>
    send<SaveOrderResponse>('PATCH', `/orders/${encodeURIComponent(id)}/payment`, { status: 'paid' } satisfies ConfirmPaymentRequest),
};
