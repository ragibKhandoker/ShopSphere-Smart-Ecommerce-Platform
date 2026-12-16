import { useCallback, useEffect, useState } from 'react';
import { homepageApi } from '../api/homepageApi.ts';
import { useAuth } from '../context/AuthContext.jsx';
import type { Shelf, ShelfKey } from '../types/homepage.ts';
import { readApiError } from '../utils/accountValidation.ts';

interface Loaded {
  shelves: Record<ShelfKey, Shelf>;
  /** The server's clock minus this device's, so countdowns follow the server. */
  clockOffset: number;
  /** Whose shelves these are: For You is different for every account. */
  for: string | null;
}

/**
 * All six homepage shelves in one request. Loaded again when someone signs in or out, so For You is never
 * another account's. A shelf the server couldn't load comes back `failed`; the others still show.
 */
export default function useHomepageShelves(limit = 12) {
  const { user, initializing } = useAuth();
  const who: string | null = user?.id ?? null;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // Wait for the sign-in to be restored, so a signed-in shopper isn't shown a guest's For You first.
    if (initializing) return;
    let cancelled = false;
    setError('');
    const asked = Date.now();
    homepageApi
      .shelves(limit)
      .then(({ shelves, serverTime }) => {
        if (cancelled) return;
        // Half the round trip: when the server most likely read its clock.
        const clockOffset = Date.parse(serverTime) - (asked + Date.now()) / 2;
        setLoaded({ shelves, clockOffset: Number.isFinite(clockOffset) ? clockOffset : 0, for: who });
      })
      .catch((err) => !cancelled && setError(readApiError(err).message));
    return () => {
      cancelled = true;
    };
  }, [initializing, who, limit, attempt]);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const current = loaded && loaded.for === who ? loaded : null;

  return {
    shelves: current?.shelves ?? null,
    clockOffset: current?.clockOffset ?? 0,
    loading: !current && !error,
    error,
    retry,
  };
}
