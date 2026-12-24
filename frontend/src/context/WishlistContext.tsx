import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { wishlistApi } from '../api/wishlistApi.ts';
import WishlistSignInPrompt from '../components/wishlist/WishlistSignInPrompt.tsx';
import type { Product } from '../types/catalog.ts';
import { readApiError } from '../utils/accountValidation.ts';
import { guestWishlist } from '../utils/guestWishlist.ts';
import { useAuth } from './AuthContext.jsx';
import { useShop } from './ShopContext.tsx';
import { trackStep } from '../monitoring/sentry.ts';

export type WishProduct = Pick<Product, 'id' | 'title' | 'brand' | 'image'>;

// The signed-in user's wishlist, kept in their account on the server. This holds only the ids:
// enough for every heart on the site and the count in the header. The wishlist page loads
// the products themselves.
interface WishlistContextValue {
  count: number;
  /** The saved ids are known (always true when signed out: there are none). */
  ready: boolean;
  isSaved: (productId: string) => boolean;
  /** A save or removal of this product is on its way to the server. */
  isPending: (productId: string) => boolean;
  /** Saves or removes a product. Signed out: asks the visitor to sign in. */
  toggle: (product: WishProduct) => Promise<void>;
  /** Empties the wishlist. Throws when the server refuses. */
  clear: () => Promise<void>;
  /** Goes up whenever the wishlist changed on the server. */
  version: number;
}

const WishlistContext = createContext<WishlistContextValue | null>(null);

/** Coming back to the tab reloads the list if it is older than this: it may have changed on another device. */
const STALE_MS = 30_000;

const sameIds = (a: string[], b: string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

export function WishlistProvider({ children }: { children: ReactNode }) {
  const { user, initializing } = useAuth();
  const { notify } = useShop();
  const userId = user?.id ?? '';
  const isAdmin = user?.role === 'admin';

  const [ids, setIds] = useState<string[]>([]);
  const [loadedFor, setLoadedFor] = useState('');
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [version, setVersion] = useState(0);
  const [prompt, setPrompt] = useState<WishProduct | null>(null);

  // The current values for work that finishes later.
  const owner = useRef(userId);
  owner.current = userId;
  const idsRef = useRef(ids);
  idsRef.current = ids;
  const busy = useRef(new Set<string>());
  const changes = useRef(0);
  const loadedAt = useRef(0);

  const load = useCallback(async () => {
    const who = owner.current;
    if (!who) return;
    const before = changes.current;
    loadedAt.current = Date.now();
    try {
      const { productIds } = await wishlistApi.ids();
      if (owner.current !== who) return;
      // A heart was pressed meanwhile: this answer may be out of date, so ask again.
      if (changes.current !== before || busy.current.size) {
        setTimeout(load, 400);
        return;
      }
      if (!sameIds(idsRef.current, productIds)) setVersion((v) => v + 1);
      setIds(productIds);
      setLoadedFor(who);
    } catch {
      loadedAt.current = 0; // tried again when the tab is next opened
    }
  }, []);

  // Another account (or none): forget the previous list at once, then load this one's. What the
  // visitor wanted to save before signing in goes into the account first.
  useEffect(() => {
    setIds([]);
    setLoadedFor('');
    busy.current.clear();
    setPending(new Set());
    if (!userId) return;
    setPrompt(null);

    const wanted = guestWishlist.wanted();
    const waiting = isAdmin ? [] : [...guestWishlist.oldList(), ...(wanted ? [wanted.id] : [])];
    if (!waiting.length) {
      load();
      return;
    }
    let cancelled = false;
    wishlistApi
      .merge(waiting)
      .then(({ productIds }) => {
        guestWishlist.clear();
        if (cancelled) return;
        setIds(productIds);
        setLoadedFor(userId);
        loadedAt.current = Date.now();
        setVersion((v) => v + 1);
        if (!wanted) return;
        if (productIds.includes(wanted.id)) notify(`“${wanted.title}” is in your wishlist now.`, { title: 'You’re signed in' });
        else notify(`“${wanted.title}” is no longer available, so it wasn’t saved.`, { title: 'You’re signed in', variant: 'info' });
      })
      // Kept in the browser and tried again next time.
      .catch(() => {
        if (!cancelled) load();
      });
    return () => {
      cancelled = true;
    };
  }, [userId, isAdmin, load, notify]);

  useEffect(() => {
    const onShow = () => {
      if (document.visibilityState === 'visible' && Date.now() - loadedAt.current > STALE_MS) load();
    };
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('focus', onShow);
    return () => {
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener('focus', onShow);
    };
  }, [load]);

  const toggle = useCallback(
    async (product: WishProduct) => {
      if (initializing) return; // not known yet whether someone is signed in
      const who = owner.current;
      if (!who) {
        setPrompt(product);
        return;
      }
      const { id, title } = product;
      if (busy.current.has(id)) return; // one request per product at a time
      busy.current.add(id);
      setPending(new Set(busy.current));
      changes.current += 1;

      // The heart changes straight away, and back again if the server refuses.
      const had = idsRef.current.includes(id);
      const at = idsRef.current.indexOf(id);
      const put = (list: string[]) => (list.includes(id) ? list : had ? [...list.slice(0, at), id, ...list.slice(at)] : [id, ...list]);
      const take = (list: string[]) => list.filter((x) => x !== id);
      setIds(had ? take : put);
      try {
        const { count } = had ? await wishlistApi.remove(id) : await wishlistApi.add(id);
        if (owner.current !== who) return;
        setVersion((v) => v + 1);
        trackStep('wishlist', had ? 'Removed from wishlist' : 'Saved to wishlist', { productId: id });
        notify(had ? `Removed from wishlist: ${title}` : `Saved to wishlist: ${title}`);
        // Something else changed it too (another tab or device). Other presses still on their way explain a difference.
        if (busy.current.size === 1 && count !== idsRef.current.length) setTimeout(load, 0);
      } catch (err) {
        if (owner.current !== who) {
          // The session ended: ask them to sign in, and save it then.
          if (!owner.current && !had) setPrompt(product);
          return;
        }
        setIds(had ? put : take);
        notify(readApiError(err).message, { title: had ? 'Couldn’t remove it' : 'Couldn’t save it', variant: 'error' });
      } finally {
        changes.current += 1;
        if (owner.current === who) {
          busy.current.delete(id);
          setPending(new Set(busy.current));
        }
      }
    },
    [initializing, notify, load],
  );

  const clear = useCallback(async () => {
    const who = owner.current;
    changes.current += 1;
    await wishlistApi.clear();
    changes.current += 1;
    if (owner.current !== who) return;
    setIds([]);
    setVersion((v) => v + 1);
  }, []);

  const value = useMemo<WishlistContextValue>(() => {
    const saved = new Set(ids);
    return {
      count: ids.length,
      ready: !initializing && loadedFor === userId,
      isSaved: (id) => saved.has(id),
      isPending: (id) => pending.has(id),
      toggle,
      clear,
      version,
    };
  }, [ids, initializing, loadedFor, userId, pending, toggle, clear, version]);

  return (
    <WishlistContext.Provider value={value}>
      {children}
      <WishlistSignInPrompt product={prompt} onClose={() => setPrompt(null)} />
    </WishlistContext.Provider>
  );
}

export const useWishlist = () => {
  const ctx = useContext(WishlistContext);
  if (!ctx) throw new Error('useWishlist must be used inside <WishlistProvider>');
  return ctx;
};
