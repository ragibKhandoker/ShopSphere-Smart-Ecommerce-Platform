// COD checks (docs/COD_RISK.md). Customers: the verification of their own COD orders (never a score). Admins: COD Fraud &
// Risk Monitoring. Every score, level and status is worked out on the server.
import type {
  AnalyzeCodRiskRequest,
  AnalyzeCodRiskResponse,
  CodCodeSentResponse,
  CodRiskDetailsResponse,
  CodRiskListResponse,
  CodRiskQuery,
  CodVerificationResponse,
  CustomerCodRiskResponse,
  LogContactAttemptRequest,
  LogContactAttemptResponse,
  ReviewCodRiskRequest,
  ReviewCodRiskResponse,
} from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

const id = (value: string) => encodeURIComponent(value);

export const codVerificationApi = {
  status: (orderId: string, signal?: AbortSignal) => request<CodVerificationResponse>(`/orders/${id(orderId)}/verification-status`, { signal }),
  sendCode: (orderId: string) => send<CodCodeSentResponse>('POST', `/orders/${id(orderId)}/verification/send-code`, {}),
  verify: (orderId: string, code: string) => send<CodVerificationResponse>('POST', `/orders/${id(orderId)}/verification/verify`, { code }),
  confirm: (orderId: string) => send<CodVerificationResponse>('POST', `/orders/${id(orderId)}/verification/confirm`, {}),
  preview: (body: AnalyzeCodRiskRequest) => send<AnalyzeCodRiskResponse>('POST', '/cod-risk/analyze', body),
};

type AdminQuery = Omit<CodRiskQuery, 'status'> & { status?: CodRiskQuery['status'] | 'open' };

export const codRiskApi = {
  list: (query: AdminQuery, signal?: AbortSignal) => request<CodRiskListResponse>(`/admin/cod-risk${toQuery(query)}`, { signal }),
  detail: (assessmentId: string, signal?: AbortSignal) => request<CodRiskDetailsResponse>(`/admin/cod-risk/${id(assessmentId)}`, { signal }),
  review: (assessmentId: string, body: ReviewCodRiskRequest) => send<ReviewCodRiskResponse>('PATCH', `/admin/cod-risk/${id(assessmentId)}/review`, body),
  logContact: (body: LogContactAttemptRequest) => send<LogContactAttemptResponse>('POST', '/admin/cod-risk/contact-attempt', body),
  reanalyze: (orderId: string) => send<AnalyzeCodRiskResponse>('POST', '/cod-risk/analyze', { orderId }),
  customer: (customerId: string, signal?: AbortSignal) => request<CustomerCodRiskResponse>(`/admin/cod-risk/customers/${id(customerId)}`, { signal }),
  reconcile: (customerId: string) => send<CustomerCodRiskResponse>('POST', `/admin/cod-risk/customers/${id(customerId)}/reconcile`, {}),
};
