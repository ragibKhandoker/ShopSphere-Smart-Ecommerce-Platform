import { useEffect, useState } from 'react';
import { api } from '../api/client.ts';
import type { SearchSuggestion } from '../types/catalog.ts';

export const MIN_SEARCH = 2;
const LIMIT = 8;
const TYPING_DELAY = 300;

// What was searched for in the last minute, so deleting a letter or opening the list again is instant.
const CACHE_MS = 60_000;
const CACHE_SIZE = 50;
const cache = new Map<string, { items: SearchSuggestion[]; at: number }>();

const cached = (key: string) => {
  const hit = cache.get(key);
  return hit && Date.now() - hit.at < CACHE_MS ? hit.items : undefined;
};
const remember = (key: string, items: SearchSuggestion[]) => {
  cache.delete(key);
  cache.set(key, { items, at: Date.now() });
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
};

interface Answer {
  /** The request it belongs to. */
  key: string;
  search: string;
  items: SearchSuggestion[];
  failed: boolean;
}

/**
 * Products for what is being typed. Asks the server once the typing pauses, and drops the request of an
 * older text. Until the new answer is there `items` are the previous ones, and `search` is what they
 * were found with. `active`: the list is open.
 */
export default function useSearchSuggestions(text: string, category: string, active: boolean) {
  const search = text.trim().replace(/\s+/g, ' ');
  const key = active && search.length >= MIN_SEARCH ? JSON.stringify([search.toLowerCase(), category]) : '';
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!key) return setAnswer(null);
    const items = cached(key);
    if (items) return setAnswer({ key, search, items, failed: false });

    const request = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { suggestions } = await api.searchSuggestions({ search, category, limit: LIMIT }, request.signal);
        if (request.signal.aborted) return;
        remember(key, suggestions);
        setAnswer({ key, search, items: suggestions, failed: false });
      } catch {
        if (!request.signal.aborted) setAnswer({ key, search, items: [], failed: true });
      }
    }, TYPING_DELAY);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
    // `key` stands for the search and the category.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  return {
    items: answer?.items ?? [],
    search: answer?.search ?? '',
    loading: key !== '' && answer?.key !== key,
    failed: answer?.failed ?? false,
    retry: () => {
      setAnswer(null);
      setAttempt((a) => a + 1);
    },
  };
}
