import type { RecentSearchesResponse } from '@shopsphere/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { searchApi } from '../api/searchApi.ts';
import { useAuth } from '../context/AuthContext.jsx';
import { useShop } from '../context/ShopContext.tsx';
import { readApiError } from '../utils/accountValidation.ts';
import { hasConsent } from '../utils/consent.ts';
import { MIN_KEYWORD, cleanKeyword, guestSearches, putFirst, searchKey } from '../utils/guestSearches.ts';

/** Opening the box again reloads an older list: it may have changed on another device. */
const STALE_MS = 30_000;

/** `id` is missing for guests, and until the server has answered. */
interface Search {
  id?: string;
  keyword: string;
}

const fromBrowser = (): Search[] => guestSearches.list().map((keyword) => ({ keyword }));

/**
 * The visitor's last searches, newest first: from their account when signed in, else from this browser.
 * What was searched for before signing in moves into the account. `active`: the list is on the screen.
 */
export default function useRecentSearches(active: boolean) {
  const { user, initializing } = useAuth();
  const { notify } = useShop();
  const userId = user?.id ?? '';

  const [items, setItems] = useState<Search[]>(fromBrowser);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');

  // The current values for work that finishes later.
  const owner = useRef(userId);
  owner.current = userId;
  /** The account's list as the server last sent it. */
  const saved = useRef<Search[]>([]);
  const loadedAt = useRef(0);
  // One request at a time, in order, so an older answer can't undo a newer change.
  const queue = useRef<Promise<void>>(Promise.resolve());
  const waiting = useRef(0);

  /** Changes show at once. The server's list replaces them after the last request, also when one failed. */
  const ask = useCallback((call: () => Promise<RecentSearchesResponse>, onError?: (err: unknown) => void) => {
    const who = owner.current;
    waiting.current += 1;
    queue.current = queue.current.then(async () => {
      let failed = false;
      try {
        if (owner.current !== who) return;
        const { searches } = await call();
        if (owner.current !== who) return;
        saved.current = searches;
        loadedAt.current = Date.now();
      } catch (err) {
        if (owner.current !== who) return;
        failed = true;
        onError?.(err);
      } finally {
        waiting.current -= 1;
        if (owner.current === who && !waiting.current) {
          setItems(saved.current);
          setStatus(failed && !loadedAt.current ? 'failed' : 'ready');
        }
      }
    });
  }, []);

  const load = useCallback(() => {
    ask(async () => {
      const before = guestSearches.list();
      if (!before.length) return searchApi.recent();
      const merged = await searchApi.merge(before);
      guestSearches.clear();
      return merged;
    });
  }, [ask]);

  // Another account, or none: forget the previous list at once.
  useEffect(() => {
    saved.current = [];
    loadedAt.current = 0;
    setItems(userId ? [] : fromBrowser());
    setStatus(userId || initializing ? 'loading' : 'ready');
    if (userId && guestSearches.list().length) load();
  }, [userId, initializing, load]);

  useEffect(() => {
    if (!active) return;
    if (!userId) setItems(fromBrowser()); // another tab may have changed it
    else if (Date.now() - loadedAt.current > STALE_MS && !waiting.current) load();
  }, [active, userId, load]);

  /** Call when a search is really made, not while typing. */
  const add = useCallback(
    (text: string) => {
      const keyword = cleanKeyword(text);
      if (keyword.length < MIN_KEYWORD) return;
      setItems((list) => putFirst(list, { keyword }));
      if (owner.current) return ask(() => searchApi.add(keyword));
      guestSearches.add(keyword);
      // Only a statistic, so only with analytics consent (docs/COOKIE_CONSENT.md).
      if (hasConsent('analytics')) searchApi.countGuest(keyword).catch(() => {});
    },
    [ask],
  );

  const refused = useCallback(
    (err: unknown) => notify(`Couldn’t update your recent searches. ${readApiError(err).message}`, { variant: 'error' }),
    [notify],
  );

  const remove = useCallback(
    (keyword: string) => {
      const same = (s: Search) => searchKey(s.keyword) === searchKey(keyword);
      setItems((list) => list.filter((s) => !same(s)));
      if (!owner.current) return guestSearches.remove(keyword);
      ask(() => {
        // Looked up now: a search made a moment ago only just got its id.
        const id = saved.current.find(same)?.id;
        return id ? searchApi.remove(id) : searchApi.recent();
      }, refused);
    },
    [ask, refused],
  );

  const clear = useCallback(() => {
    setItems([]);
    if (!owner.current) return guestSearches.clear();
    ask(() => searchApi.clear(), refused);
  }, [ask, refused]);

  const retry = useCallback(() => {
    setStatus('loading');
    load();
  }, [load]);

  return { keywords: items.map((s) => s.keyword), loading: status === 'loading', failed: status === 'failed', add, remove, clear, retry };
}
