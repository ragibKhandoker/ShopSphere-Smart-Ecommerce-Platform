import { useCallback, useEffect, useState } from 'react';
import { recommendationApi } from '../api/recommendationApi.ts';
import type { FrequentlyBoughtTogether, RecommendedProduct } from '../types/recommendation.ts';
import { readApiError } from '../utils/accountValidation.ts';

interface Loaded {
  productId: string;
  frequentlyBoughtTogether?: FrequentlyBoughtTogether;
  similar?: RecommendedProduct[];
  customersAlsoBought?: RecommendedProduct[];
  error?: string;
}

/** The product page's recommendations, in one request. Never another product's while the next one loads. */
export default function useRecommendations(productId: string | undefined) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!productId) return;
    let cancelled = false;
    recommendationApi
      .forProduct(productId)
      .then(({ frequentlyBoughtTogether, similar, customersAlsoBought }) => {
        if (!cancelled) setLoaded({ productId, frequentlyBoughtTogether, similar, customersAlsoBought });
      })
      .catch((err) => !cancelled && setLoaded({ productId, error: readApiError(err).message }));
    return () => {
      cancelled = true;
    };
  }, [productId, attempt]);

  const retry = useCallback(() => {
    setLoaded(null);
    setAttempt((n) => n + 1);
  }, []);

  const current = loaded?.productId === productId ? loaded : null;
  return { ...current, loading: !current, error: current?.error ?? '', retry };
}
