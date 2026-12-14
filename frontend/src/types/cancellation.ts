// Cancelling orders and stock movements: from the API contract (shared/src/cancellation.ts), under the names this app uses.
import type { CancellationListResponse, CancelRequestListResponse, InventoryTransactionListResponse } from '@shopsphere/shared';

export type {
  AdminAnswerCancelRequest as AdminAnswerInput,
  AnswerCancelRequest as AnswerInput,
  AskToCancelRequest as AskToCancelInput,
  Cancellation,
  CancellationQuery,
  CancellationRecord,
  CancelReason,
  CancelRequest,
  CancelRequestQuery,
  CancelRequestRecord,
  CancelRole,
  OrderCancellation,
  CustomerCancelReason,
  InventoryTransaction,
  InventoryTransactionQuery,
  RefundStatus,
  SellerCancellation,
  UpdateRefundRequest as RefundInput,
} from '@shopsphere/shared';

export type CancellationPage = Omit<CancellationListResponse, 'success'>;
export type CancelRequestPage = Omit<CancelRequestListResponse, 'success'>;
export type InventoryTransactionPage = Omit<InventoryTransactionListResponse, 'success'>;
