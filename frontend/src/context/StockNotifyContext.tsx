import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { stockNotificationApi } from '../api/stockNotificationApi.ts';
import NotifyMeModal from '../components/stock/NotifyMeModal.tsx';
import type { Product } from '../types/catalog.ts';
import { useAuth } from './AuthContext.jsx';
import { useShop } from './ShopContext.tsx';

export type NotifyProduct = Pick<Product, 'id' | 'title' | 'brand' | 'image'>;

// "Notify me when available" for the whole shop: one dialog that every button opens, and which products this
// visitor is already waiting for, so the buttons can say so.
interface StockNotifyContextValue {
  /** Opens the dialog for a sold-out product. */
  open: (product: NotifyProduct) => void;
  /** Waiting for this product. For guests only what they asked since the page was loaded. */
  isWaiting: (productId: string) => boolean;
  /** Asks the server once what a signed-in customer is waiting for. Called by the buttons, so pages without one don't. */
  ensureLoaded: () => void;
  /** Cancelled on the account page, or seen to be in stock: the buttons start anew. */
  forget: (productId: string) => void;
  /** The server said it is back in stock already: the product page loads it again, cards lead to it. */
  isBack: (productId: string) => boolean;
  /** Goes up with every new subscription. */
  version: number;
}

const StockNotifyContext = createContext<StockNotifyContextValue | null>(null);

const without = (list: ReadonlySet<string>, id: string) => new Set([...list].filter((x) => x !== id));

export function StockNotifyProvider({ children }: { children: ReactNode }) {
  const { user, initializing } = useAuth() as { user: { id: string; email: string } | null; initializing: boolean };
  const { notify } = useShop();
  const userId = user?.id ?? '';
  const [product, setProduct] = useState<NotifyProduct | null>(null);
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(new Set());
  const [back, setBack] = useState<ReadonlySet<string>>(new Set());
  const [version, setVersion] = useState(0);

  const owner = useRef(userId);
  owner.current = userId;
  const loadedFor = useRef('');

  // Another account, or none: its own list.
  useEffect(() => {
    loadedFor.current = '';
    setWaiting(new Set());
    setProduct(null);
  }, [userId]);

  const ensureLoaded = useCallback(() => {
    const who = userId;
    if (!who || loadedFor.current === who) return;
    loadedFor.current = who;
    stockNotificationApi
      .mine({ limit: 50 })
      .then(({ subscriptions }) => {
        if (owner.current !== who) return;
        const ids = subscriptions.flatMap((s) => (s.status === 'pending' && s.product.id ? [s.product.id] : []));
        setWaiting((now) => new Set([...now, ...ids]));
      })
      // Only a hint for the buttons: the server refuses a second subscription anyway.
      .catch(() => {
        if (loadedFor.current === who) loadedFor.current = '';
      });
  }, [userId]);

  const onSubscribed = useCallback(
    (id: string, already: boolean, alertsOff: boolean) => {
      setWaiting((now) => new Set([...now, id]));
      setVersion((v) => v + 1);
      setProduct(null);
      const text = alertsOff
        ? 'But your back-in-stock alerts are switched off. Switch them on in your notification settings to hear from us.'
        : 'We’ll notify you as soon as this product is back in stock.';
      notify(text, {
        title: already ? 'You’re already on the list' : 'You’re on the list!',
        variant: already || alertsOff ? 'info' : 'success',
        duration: 6000,
      });
    },
    [notify],
  );

  const onInStock = useCallback(
    (id: string) => {
      setBack((now) => new Set([...now, id]));
      setProduct(null);
      notify('It came back a moment ago, so there is nothing to wait for. You can order it now.', { title: 'Good news: it’s in stock!', duration: 6000 });
    },
    [notify],
  );
  const open = useCallback(
    (p: NotifyProduct) => {
      if (!initializing) setProduct(p); // not known yet whose email address it is
    },
    [initializing],
  );
  const forget = useCallback((id: string) => {
    setWaiting((now) => (now.has(id) ? without(now, id) : now));
    setBack((now) => (now.has(id) ? without(now, id) : now));
  }, []);
  const close = useCallback(() => setProduct(null), []);

  const value = useMemo<StockNotifyContextValue>(
    () => ({ open, isWaiting: (id) => waiting.has(id), ensureLoaded, forget, isBack: (id) => back.has(id), version }),
    [open, waiting, ensureLoaded, forget, back, version],
  );

  return (
    <StockNotifyContext.Provider value={value}>
      {children}
      <NotifyMeModal product={product} accountEmail={user?.email ?? ''} onSubscribed={onSubscribed} onInStock={onInStock} onClose={close} />
    </StockNotifyContext.Provider>
  );
}

export const useStockNotify = () => {
  const ctx = useContext(StockNotifyContext);
  if (!ctx) throw new Error('useStockNotify must be used inside <StockNotifyProvider>');
  return ctx;
};
