// Recommendations on the product page (docs/RECOMMENDATIONS.md).
import type { CartCheckRequest, CartCheckResponse, ProductRecommendationsResponse } from '@shopsphere/shared';
import { request, send, toQuery } from './client.ts';

export const recommendationApi = {
  /** Frequently Bought Together, Similar Products and Customers Also Bought, without a product twice. */
  forProduct: (productId: string, limit = 12) => request<ProductRecommendationsResponse>(`/recommendations/${productId}${toQuery({ limit })}`),
  /** The products as they are now (price and stock from the database), before adding them to the cart. */
  cartCheck: (productIds: string[]) => send<CartCheckResponse>('POST', '/recommendations/cart-check', { productIds } satisfies CartCheckRequest),
};
