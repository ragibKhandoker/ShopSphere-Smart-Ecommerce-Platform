// Returning delivered items: from the API contract (shared/src/returns.ts), under the names this app uses.
import type { ReturnListResponse } from '@shopsphere/shared';

export type {
  AnswerReturnRequest as AnswerReturnInput,
  OrderReturn,
  RequestReturnRequest as ReturnInput,
  ReturnedItem,
  ReturnEvent,
  ReturnQuery,
  ReturnReason,
  ReturnRecord,
  ReturnStatus,
  SellerReturn,
  UpdateReturnRefundRequest as ReturnRefundInput,
} from '@shopsphere/shared';

export type ReturnPage = Omit<ReturnListResponse, 'success'>;
