import { useCallback, useEffect, useState } from 'react';
import { reviewApi } from '../api/reviewApi.ts';
import type { MyReview } from '../types/store.ts';

/** The signed-in customer's reviews of these products. Null until they are known. */
export default function useMyReviews(productIds: string[]) {
  const [reviews, setReviews] = useState<Map<string, MyReview> | null>(null);
  const key = productIds.join(',');

  useEffect(() => {
    setReviews(null);
    if (!key) return;
    let cancelled = false;
    reviewApi
      .mine(key.split(','))
      .then((res) => !cancelled && setReviews(new Map(res.reviews.map((r) => [r.productId, r]))))
      .catch(() => {}); // the order itself is what matters on that page
    return () => {
      cancelled = true;
    };
  }, [key]);

  const change = useCallback((productId: string, review: MyReview | null) => {
    setReviews((known) => {
      const next = new Map(known);
      if (review) next.set(productId, review);
      else next.delete(productId);
      return next;
    });
  }, []);

  return { reviews, change };
}
