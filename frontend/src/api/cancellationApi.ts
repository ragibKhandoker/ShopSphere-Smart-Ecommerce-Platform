// Cancellations, refunds and stock movements for admins (/api/admin). Customers cancel with ordersApi,
// sellers with sellerApi.
import type {
  AdminAnswerCancelRequest,
  AdminCancelOrderRequest,
  CancellationListResponse,
  CancellationQuery,
  CancelRequestListResponse,
  CancelRequestQuery,
  InventoryTransactionListResponse,
  InventoryTransactionQuery,
  SaveOrderResponse,
  UpdateRefundRequest,
} from '@shopsphere/shared';
import { request, send } from './client.ts';

/** Without what isn't set. */
export const query = (params: object) => {
  const q = new URLSearchParams(
    Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== '')
      .map(([k, v]) => [k, String(v)]),
  ).toString();
  return q ? `?${q}` : '';
};

const order = (id: string) => `/admin/orders/${encodeURIComponent(id)}`;

export const cancellationApi = {
  cancel: (id: string, data: AdminCancelOrderRequest) => send<SaveOrderResponse>('POST', `${order(id)}/cancel`, data),

  answerRequest: (id: string, data: AdminAnswerCancelRequest) => send<SaveOrderResponse>('POST', `${order(id)}/cancellation-request`, data),

  updateRefund: (id: string, cancellationId: string, data: UpdateRefundRequest) =>
    send<SaveOrderResponse>('PATCH', `${order(id)}/cancellations/${encodeURIComponent(cancellationId)}/refund`, data),

  list: (params: CancellationQuery) => request<CancellationListResponse>(`/admin/cancellations${query(params)}`),

  requests: (params: CancelRequestQuery) => request<CancelRequestListResponse>(`/admin/cancellation-requests${query(params)}`),

  stockMovements: (params: InventoryTransactionQuery) => request<InventoryTransactionListResponse>(`/admin/inventory/transactions${query(params)}`),
};
