import type { CartCheckRequest, RecommendationQuery } from '@shopsphere/shared';
import * as z from 'zod';
import { objectId, paging } from './commonValidator.ts';

// Product recommendations (/api/v1/recommendations, docs/RECOMMENDATIONS.md).

const productParams = z.object({ productId: objectId('Invalid product id') });

// GET /api/v1/recommendations/:productId[/similar|/customers-also-bought]?limit=
export const recommendationsRequest = {
  params: productParams,
  query: z.object({ limit: paging(8, 24).limit }) satisfies z.ZodType<RecommendationQuery>,
};

// GET /api/v1/recommendations/:productId/frequently-bought-together
export const fbtRequest = { params: productParams };

/** Products added to the cart at once: the product and its companions. */
export const CART_CHECK_MAX = 10;

// POST /api/v1/recommendations/cart-check   { productIds }
export const cartCheckRequest = {
  body: z.strictObject({
    productIds: z
      .array(objectId('Invalid product id'), 'productIds must be a list of product ids')
      .min(1, 'Choose at least one product')
      .max(CART_CHECK_MAX, `At most ${CART_CHECK_MAX} products at once`),
  }) satisfies z.ZodType<CartCheckRequest>,
};
