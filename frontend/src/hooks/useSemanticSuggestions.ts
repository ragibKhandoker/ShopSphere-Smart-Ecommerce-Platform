import type { SearchSuggestion, SemanticSuggestion } from '@shopsphere/shared';
import { useEffect, useState } from 'react';
import { semanticSearchApi } from '../api/semanticSearchApi.ts';

// Smart search suggestions while typing (docs/SEMANTIC_SEARCH.md): searches to try and products by meaning. Asks
// only once typing pauses (a little longer than the keyword box: each new query may cost an AI call on the server),
// drops the answer to an older text, and keeps the last answers for a minute so going back a letter is instant.

export const MIN_SMART_SEARCH = 2;
const TYPING_DELAY = 400;
const CACHE_MS = 60_000;
const CACHE_SIZE = 50;

interface Suggestions {
  queries: SemanticSuggestion[];
  products: SearchSuggestion[];
}

const cache = new Map<string, { value: Suggestions; at: number }>();

const cached = (key: string) => {
  const hit = cache.get(key);
  return hit && Date.now() - hit.at < CACHE_MS ? hit.value : undefined;
};
const remember = (key: string, value: Suggestions) => {
  cache.delete(key);
  cache.set(key, { value, at: Date.now() });
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value!);
};

interface Answer extends Suggestions {
  key: string;
  search: string;
  failed: boolean;
}

const NONE: Suggestions = { queries: [], products: [] };

export default function useSemanticSuggestions(text: string, active: boolean) {
  const search = text.trim().replace(/\s+/g, ' ');
  const key = active && search.length >= MIN_SMART_SEARCH ? search.toLowerCase() : '';
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!key) return setAnswer(null);
    const hit = cached(key);
    if (hit) return setAnswer({ key, search, ...hit, failed: false });

    const request = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const { queries, products } = await semanticSearchApi.suggestions(search, request.signal);
        if (request.signal.aborted) return;
        remember(key, { queries, products });
        setAnswer({ key, search, queries, products, failed: false });
      } catch {
        if (!request.signal.aborted) setAnswer({ key, search, ...NONE, failed: true });
      }
    }, TYPING_DELAY);
    return () => {
      clearTimeout(timer);
      request.abort();
    };
    // `key` stands for the search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt]);

  return {
    queries: answer?.queries ?? NONE.queries,
    products: answer?.products ?? NONE.products,
    search: answer?.search ?? '',
    loading: key !== '' && answer?.key !== key,
    failed: answer?.failed ?? false,
    retry: () => {
      setAnswer(null);
      setAttempt((a) => a + 1);
    },
  };
}
