// The signed-in customer's own reviews of products they bought from sellers.
import type { ApiOk, MyReviewsResponse, SaveReviewRequest, SaveReviewResponse } from '@shopsphere/shared';
import { request, send } from './client.ts';

export const reviewApi = {
  mine: (productIds: string[]) => request<MyReviewsResponse>(`/reviews/mine?productIds=${productIds.join(',')}`),
  save: (data: SaveReviewRequest) => send<SaveReviewResponse>('PUT', '/reviews', data),
  remove: (productId: string) => send<ApiOk<{ message: string }>>('DELETE', `/reviews/${encodeURIComponent(productId)}`),
};
