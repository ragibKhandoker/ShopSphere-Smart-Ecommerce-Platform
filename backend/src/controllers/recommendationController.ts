import type { CartCheckResponse, FrequentlyBoughtTogetherResponse, ProductRecommendationsResponse, RecommendationListResponse } from '@shopsphere/shared';
import type { Request, Response } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import {
  checkForCart,
  customersAlsoBought,
  frequentlyBoughtTogether,
  productRecommendations,
  similarProducts,
} from '../services/recommendations.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { cartCheckRequest, fbtRequest, recommendationsRequest } from '../validators/recommendationValidator.ts';

// Recommendations on the product page (docs/RECOMMENDATIONS.md). The same for everyone, so a browser or a
// CDN may keep them for a minute; prices and stock are checked again before anything goes in the cart.

const notFound = (res: Response) => fail(res, 404, 'PRODUCT_NOT_FOUND', 'Product not found');
const shared = (res: Response) => res.set('Cache-Control', 'public, max-age=60');

// GET /api/v1/recommendations/:productId?limit=   Every section at once, without a product twice.
export const getRecommendations = async (req: Request, res: Reply<ProductRecommendationsResponse>) => {
  const { params, query } = validated(req, recommendationsRequest);
  const result = await productRecommendations(params.productId, query.limit);
  if (!result) return notFound(res);
  shared(res);
  res.json({ success: true, ...result });
};

// GET /api/v1/recommendations/:productId/frequently-bought-together
export const getFrequentlyBoughtTogether = async (req: Request, res: Reply<FrequentlyBoughtTogetherResponse>) => {
  const { params } = validated(req, fbtRequest);
  const result = await frequentlyBoughtTogether(params.productId);
  if (!result) return notFound(res);
  shared(res);
  res.json({ success: true, ...result });
};

// GET /api/v1/recommendations/:productId/similar?limit=
export const getSimilar = async (req: Request, res: Reply<RecommendationListResponse>) => {
  const { params, query } = validated(req, recommendationsRequest);
  const items = await similarProducts(params.productId, query.limit);
  if (!items) return notFound(res);
  shared(res);
  res.json({ success: true, items });
};

// GET /api/v1/recommendations/:productId/customers-also-bought?limit=
export const getCustomersAlsoBought = async (req: Request, res: Reply<RecommendationListResponse>) => {
  const { params, query } = validated(req, recommendationsRequest);
  const items = await customersAlsoBought(params.productId, query.limit);
  if (!items) return notFound(res);
  shared(res);
  res.json({ success: true, items });
};

// POST /api/v1/recommendations/cart-check   { productIds }   Prices and stock from the database.
export const postCartCheck = async (req: Request, res: Reply<CartCheckResponse>) => {
  const { productIds } = validated(req, cartCheckRequest).body;
  res.set('Cache-Control', 'no-store');
  res.json({ success: true, items: await checkForCart(productIds) });
};
