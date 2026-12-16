import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../api/client.ts';
import { storeApi } from '../api/storeApi.ts';
import { useAuth } from '../context/AuthContext.jsx';
import type { PublicStore } from '../types/store.ts';
import { readApiError } from '../utils/accountValidation.ts';
import { hasConsent } from '../utils/consent.ts';

interface Loaded {
  /** The address that was asked for. */
  slug: string;
  store?: PublicStore;
  missing?: boolean;
  error?: string;
}

/**
 * The store at an address. `store.slug` differs from `slug` when the store has moved: the page then goes
 * to the new address. Opening a store counts as a visit.
 */
export default function useStore(slug: string) {
  const { initializing } = useAuth();
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    storeApi
      .get(slug)
      .then(({ store }) => !cancelled && setLoaded({ slug, store }))
      .catch((err) => {
        if (cancelled) return;
        const missing = err instanceof ApiError && err.status === 404;
        setLoaded({ slug, missing, error: readApiError(err).message });
      });
    return () => {
      cancelled = true;
    };
  }, [slug, attempt]);

  // Never another store's details while this one loads.
  const current = loaded && (loaded.slug === slug || loaded.store?.slug === slug) ? loaded : null;
  const store = current?.store;

  // After the sign-in is restored, so that an account isn't counted as a guest as well.
  const visited = store?.slug;
  useEffect(() => {
    // Only a statistic, so only with analytics consent (docs/COOKIE_CONSENT.md); nothing the visitor needs to know.
    if (visited && !initializing && hasConsent('analytics')) storeApi.countView(visited).catch(() => {});
  }, [visited, initializing]);

  const retry = useCallback(() => {
    setLoaded(null);
    setAttempt((n) => n + 1);
  }, []);

  return { store, loading: !current, missing: Boolean(current?.missing), error: current?.error ?? '', retry };
}
