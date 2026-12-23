// Odd-price detection (docs/PRICE_ANOMALY.md). Sellers: the price check of the product form, and their products'
// price history. Admins: Price Anomaly Monitoring. Every score is computed on the server.
import type {
  PriceAnalyzeRequest,
  PriceAnalyzeResponse,
  PriceAnomalyDetailResponse,
  PriceAnomalyListResponse,
  PriceAnomalyQuery,
  PriceHistoryResponse,
  PriceReviewRequest,
  PriceReviewResponse,
} from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

const id = (value: string) => encodeURIComponent(value);

export const priceAnomalyApi = {
  analyze: (body: PriceAnalyzeRequest, signal?: AbortSignal) => request<PriceAnalyzeResponse>('/price-anomaly/analyze', { method: 'POST', body: JSON.stringify(body), signal }),
  history: (productId: string, page = 1, signal?: AbortSignal) => request<PriceHistoryResponse>(`/products/${id(productId)}/price-history${toQuery({ page, limit: 20 })}`, { signal }),

  list: (query: PriceAnomalyQuery, signal?: AbortSignal) => request<PriceAnomalyListResponse>(`/admin/price-anomaly${toQuery(query)}`, { signal }),
  detail: (alertId: string, signal?: AbortSignal) => request<PriceAnomalyDetailResponse>(`/admin/price-anomaly/${id(alertId)}`, { signal }),
  review: (alertId: string, body: PriceReviewRequest) => send<PriceReviewResponse>('PATCH', `/admin/price-anomaly/${id(alertId)}/review`, body),
};
