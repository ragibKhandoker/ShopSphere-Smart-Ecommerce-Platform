// Cancellations, refunds and stock movements for admins (/api/v1/admin). Customers cancel with ordersApi,
// sellers with sellerApi.
import type {
  AdminAnswerCancelRequest,
  AdminCancelOrderRequest,
  AnswerReturnRequest,
  CancellationListResponse,
  CancellationQuery,
  CancelRequestListResponse,
  CancelRequestQuery,
  InventoryTransactionListResponse,
  InventoryTransactionQuery,
  ReturnListResponse,
  ReturnQuery,
  SaveOrderResponse,
  UpdateRefundRequest,
  UpdateReturnRefundRequest,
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

  // Returns of delivered items (docs/RETURNS.md): for ShopSphere's own packages, or to step in for a shop.
  answerReturn: (id: string, returnId: string, data: AnswerReturnRequest) =>
    send<SaveOrderResponse>('PATCH', `${order(id)}/returns/${encodeURIComponent(returnId)}`, data),
  updateReturnRefund: (id: string, returnId: string, data: UpdateReturnRefundRequest) =>
    send<SaveOrderResponse>('PATCH', `${order(id)}/returns/${encodeURIComponent(returnId)}/refund`, data),
  returns: (params: ReturnQuery) => request<ReturnListResponse>(`/admin/returns${query(params)}`),

  list: (params: CancellationQuery) => request<CancellationListResponse>(`/admin/cancellations${query(params)}`),

  requests: (params: CancelRequestQuery) => request<CancelRequestListResponse>(`/admin/cancellation-requests${query(params)}`),

  stockMovements: (params: InventoryTransactionQuery) => request<InventoryTransactionListResponse>(`/admin/inventory/transactions${query(params)}`),
};
