import type { ApiOk, MyReviewsResponse, SaveReviewResponse } from '@shopsphere/shared';
import type { Request } from 'express';
import { validated } from '../middleware/validateMiddleware.ts';
import { deleteReview, reviewsBy, saveReview } from '../services/reviews.ts';
import { fail, type Reply } from '../utils/apiResponse.ts';
import { deleteReviewRequest, myReviewsRequest, saveReviewRequest } from '../validators/storeValidator.ts';

// The signed-in customer's reviews of products they bought from sellers.

const userId = (req: Request) => (req as Request & { user: { id: string } }).user.id;

// GET /api/v1/reviews/mine?productIds=a,b
export const getMyReviews = async (req: Request, res: Reply<MyReviewsResponse>) => {
  res.json({ success: true, reviews: await reviewsBy(userId(req), validated(req, myReviewsRequest).query.productIds) });
};

// PUT /api/v1/reviews   { productId, rating, comment? }   201 for a new review, 200 for a changed one
export const putReview = async (req: Request, res: Reply<SaveReviewResponse>) => {
  const result = await saveReview(userId(req), validated(req, saveReviewRequest).body);
  if ('problem' in result) {
    return result.problem === 'own_product'
      ? fail(res, 403, 'OWN_STORE', 'You can’t review your own products')
      : fail(res, 403, 'NOT_PURCHASED', 'You can review a seller’s product after your order of it has been delivered');
  }
  res.status(result.created ? 201 : 200).json({
    success: true,
    message: result.created ? 'Thank you for your review' : 'Your review was updated',
    review: result.review,
  });
};

// DELETE /api/v1/reviews/:productId
export const removeReview = async (req: Request, res: Reply<ApiOk<{ message: string }>>) => {
  const deleted = await deleteReview(userId(req), validated(req, deleteReviewRequest).params.productId);
  if (!deleted) return fail(res, 404, 'NOT_FOUND', 'Review not found');
  res.json({ success: true, message: 'Your review was deleted' });
};
