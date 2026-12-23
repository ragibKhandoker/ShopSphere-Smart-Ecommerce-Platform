import type { SemanticSearchQuery, SemanticSearchResponse } from '@shopsphere/shared';
import { useEffect, useState } from 'react';
import { semanticSearchApi } from '../api/semanticSearchApi.ts';
import { ApiError } from '../api/client.ts';

/**
 * One page of Smart search results (docs/SEMANTIC_SEARCH.md). Loads again when the query, a filter or the page
 * changes; an older request still on its way is cancelled, so its answer can never replace a newer one.
 */
export default function useSemanticSearch(query: SemanticSearchQuery | null) {
  // As text, so it loads again only when something really changed.
  const key = query ? JSON.stringify(query) : '';
  const [data, setData] = useState<SemanticSearchResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(Boolean(key));
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!key) {
      setData(null);
      setLoading(false);
      return;
    }
    const request = new AbortController();
    setLoading(true);
    setError('');
    semanticSearchApi
      .search(JSON.parse(key) as SemanticSearchQuery, request.signal)
      .then((res) => !request.signal.aborted && setData(res))
      .catch((err) => {
        if (request.signal.aborted) return;
        const busy = err instanceof ApiError && err.status === 429;
        setError(busy ? 'You’ve searched a lot in a short time. Please wait a minute and try again.' : err instanceof Error ? err.message : 'Something went wrong. Please try again.');
      })
      .finally(() => !request.signal.aborted && setLoading(false));
    return () => request.abort();
  }, [key, attempt]);

  return { data, error, loading, retry: () => setAttempt((a) => a + 1) };
}
