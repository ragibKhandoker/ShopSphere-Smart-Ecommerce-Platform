import { useEffect, useState } from 'react';
import { searchApi } from '../api/searchApi.ts';

/** The server works the list out once a minute as well. */
const FRESH_MS = 60_000;
let cache: { keywords: string[]; at: number } | null = null;

/**
 * What people search for most. Asked for when the search box opens (`active`), at most once a minute.
 * It is an extra: when it can't be loaded there simply is no list.
 */
export default function usePopularSearches(active: boolean) {
  const [keywords, setKeywords] = useState(cache?.keywords ?? []);
  const [loading, setLoading] = useState(!cache);

  useEffect(() => {
    if (!active || (cache && Date.now() - cache.at < FRESH_MS)) return;
    // Not cancelled when the box closes: the answer is for the next time it opens.
    searchApi
      .popular()
      .then(({ searches }) => {
        cache = { keywords: searches.map((s) => s.keyword), at: Date.now() };
        setKeywords(cache.keywords);
      })
      .catch(() => {}) // asked again the next time the box opens
      .finally(() => setLoading(false));
  }, [active]);

  return { keywords, loading };
}
