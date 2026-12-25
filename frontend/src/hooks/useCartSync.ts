import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from 'react';
import { cartApi } from '../api/cartApi.ts';
import { useAuth } from '../context/AuthContext.jsx';
import type { CartItem } from '../types/catalog.ts';
import type { SavedCartItem } from '../types/customerAlert.ts';
import { ApiError } from '../api/client.ts';
import { toast } from '../utils/toast.ts';

// Keeps the cart of this browser and the one in the account the same (docs/CUSTOMER_ALERTS.md), so it is there on
// the customer's other devices and they hear about price drops. Guests only have the one in the browser.
//
// The mark says whose cart was saved last from here, and what was in it. With it, on sign-in or a reload:
//   the cart is as it was saved   the account's cart counts: it may have changed on another device
//   changed since, same account   this browser's cart counts: the change didn't get through yet
//   put together as a guest       both together
//   another account's             left to that account; this one gets its own

const MARK = 'ss_cart_sync';
/** A few quick changes are sent as one. */
const WAIT_MS = 500;
/** Coming back to the tab asks again if the last answer is older than this. */
const STALE_MS = 30_000;
const MAX_LINES = 100;
const MAX_QTY = 999;

interface Mark {
  owner: string;
  saved: string;
}

const readMark = (): Mark | null => {
  try {
    return JSON.parse(localStorage.getItem(MARK) ?? 'null') as Mark | null;
  } catch {
    return null;
  }
};
const writeMark = (mark: Mark) => {
  try {
    localStorage.setItem(MARK, JSON.stringify(mark));
  } catch {
    /* storage is blocked: the carts are put together again next time */
  }
};

/** Which products and how many, whatever their order. */
const contents = (cart: { id: string; qty: number }[]) =>
  cart
    .map((i) => `${i.id}:${i.qty}`)
    .sort()
    .join();

const toCartItem = ({ productId, quantity, addedAt, title, brand, image, price }: SavedCartItem): CartItem => ({ id: productId, qty: quantity, addedAt, title, brand, image, price });

const together = (saved: CartItem[], here: CartItem[]) => [
  ...saved.map((s) => ({ ...s, qty: Math.max(s.qty, here.find((h) => h.id === s.id)?.qty ?? 0) })),
  ...here.filter((h) => !saved.some((s) => s.id === h.id)),
];

export default function useCartSync(cart: CartItem[], setCart: Dispatch<SetStateAction<CartItem[]>>) {
  const { user } = useAuth();
  const userId = user && user.role !== 'admin' ? user.id : '';

  // The current values for answers that come later.
  const owner = useRef(userId);
  owner.current = userId;
  const now = useRef(cart);
  now.current = cart;
  /** The account whose cart was loaded. Before that nothing is sent: it would overwrite what is there. */
  const loadedFor = useRef('');
  const loading = useRef(false);
  const loadedAt = useRef(0);
  /** Said once, until saving works again. */
  const warned = useRef(false);

  const push = useCallback(async () => {
    const who = owner.current;
    const saved = contents(now.current);
    if (!who || loadedFor.current !== who || readMark()?.saved === saved) return;
    try {
      await cartApi.save(now.current.slice(0, MAX_LINES).map((i) => ({ productId: i.id, quantity: Math.min(MAX_QTY, i.qty) })));
      warned.current = false;
      if (owner.current === who) writeMark({ owner: who, saved });
    } catch (err) {
      // Kept in the browser; sent with the next change, or when the page is opened again. Offline and signed out
      // have messages of their own.
      if (err instanceof ApiError && (err.status >= 500 || err.status === 429) && !warned.current) {
        warned.current = true;
        toast.warning('It’s safe on this device. We’ll try to save it to your account again with your next change.', { id: 'cart-sync', title: 'Couldn’t save your cart' });
      }
    }
  }, []);

  const load = useCallback(async () => {
    const who = owner.current;
    if (!who || loading.current) return;
    loading.current = true;
    loadedAt.current = Date.now();
    try {
      const answer = (await cartApi.get()).items;
      if (owner.current !== who) return;
      const mark = readMark();
      const here = now.current;
      // The account's cart doesn't say how many are left: what this browser knows about that stays.
      const saved = answer.map((i) => ({ ...toCartItem(i), stock: here.find((h) => h.id === i.productId)?.stock }));
      const untouched = mark !== null && contents(here) === mark.saved;
      const next = untouched ? saved : mark?.owner === who ? here : together(saved, here);
      loadedFor.current = who;
      writeMark({ owner: who, saved: contents(saved) });
      if (contents(next) !== contents(here)) {
        now.current = next;
        setCart(next);
      }
      void push(); // nothing to do when both are the same now
    } catch {
      loadedAt.current = 0;
    } finally {
      loading.current = false;
      // Signed in to another account meanwhile.
      if (owner.current && owner.current !== who) void load();
    }
  }, [push, setCart]);

  useEffect(() => {
    loadedFor.current = '';
    if (userId) void load();
  }, [userId, load]);

  useEffect(() => {
    if (!userId) return;
    const timer = setTimeout(() => void (loadedFor.current === userId ? push() : load()), WAIT_MS);
    return () => clearTimeout(timer);
  }, [cart, userId, push, load]);

  useEffect(() => {
    const onChange = () => {
      if (document.visibilityState === 'hidden') void push();
      else if (Date.now() - loadedAt.current > STALE_MS) void load();
    };
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, [push, load]);
}
