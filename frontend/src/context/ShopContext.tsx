import type { CurrentPrice } from '@shopsphere/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { homepageApi } from '../api/homepageApi.ts';
import useCartSync from '../hooks/useCartSync.ts';
import type { CartItem, Product } from '../types/catalog.ts';
import { cartFrom, limitReason, mostOf } from '../utils/cart.ts';
import { trackStep } from '../monitoring/sentry.ts';
import { toast, type ToastOptions, type ToastType } from '../utils/toast.ts';

type CartProduct = Pick<Product, 'id' | 'title' | 'brand' | 'price' | 'image'> & { stock?: number };

/** For notify(): a toast (utils/toast.ts) with its type as an option. Default: success. */
export interface NotifyOptions extends ToastOptions {
  variant?: Exclude<ToastType, 'loading'>;
}

/** The same as toast.success(), toast.error()... for components that have it from useShop(). */
const notify = (message: string, { variant = 'success', ...options }: NotifyOptions = {}) => {
  toast.show(variant, message, options);
};

export interface ShopContextValue {
  cart: CartItem[];
  cartCount: number;
  subtotal: number;
  cartOpen: boolean;
  setCartOpen: Dispatch<SetStateAction<boolean>>;
  /**
   * Never more than there is, or than one order can have. Says what happened, unless `quiet`. Returns how many
   * went in: 0 when the cart had the most already.
   */
  addToCart: (product: CartProduct, qty?: number, options?: { quiet?: boolean }) => number;
  /**
   * Several products at once (Frequently Bought Together), one of each. Products already in the cart are
   * left as they are, not added twice. Says what happened in one notice and returns the counts.
   */
  addItemsToCart: (products: CartProduct[]) => { added: number; already: number };
  /** Kept within the stock. 0 takes it out. */
  updateQty: (id: string, qty: number) => void;
  removeFromCart: (id: string) => void;
  /** Empties the cart, e.g. after an order is placed. */
  clearCart: () => void;
  /** What the server says now: the prices, and the stock where it says that too. */
  updatePrices: (prices: (CurrentPrice & { stock?: number })[]) => void;
  notify: (message: string, options?: NotifyOptions) => void;
}

// Cart (saved in localStorage, and in the account: hooks/useCartSync.ts) state, shared across the app. The wishlist is in WishlistContext.
const ShopContext = createContext<ShopContextValue | null>(null);

function load<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(localStorage.getItem(key) ?? 'null') as T | null) ?? fallback;
  } catch {
    return fallback;
  }
}

// Storage can be unavailable (private mode, blocked third-party storage): never crash on it.
const save = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
};

const CART = 'ss_cart';
const loadCart = () => cartFrom(load<unknown>(CART, []));

export function ShopProvider({ children }: { children: ReactNode }) {
  const [cart, show] = useState<CartItem[]>(loadCart);
  // The cart after every change so far, also those not drawn yet: two quick presses count from each other.
  const latest = useRef(cart);
  const setCart = useCallback((next: SetStateAction<CartItem[]>) => {
    latest.current = typeof next === 'function' ? next(latest.current) : next;
    show(latest.current);
  }, []);
  const [cartOpen, setCartOpen] = useState(false);

  useEffect(() => {
    save(CART, cart);
  }, [cart]);
  // Changed in another tab: without this, the next change here would undo it.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => (e.key === CART || e.key === null) && setCart(loadCart());
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [setCart]);
  useCartSync(cart, setCart);

  const addToCart = useCallback(
    (product: CartProduct, qty = 1, { quiet = false } = {}) => {
      const { id, title, brand, price, image } = product;
      const existing = latest.current.find((i) => i.id === id);
      const stock = product.stock ?? existing?.stock;
      const had = existing?.qty ?? 0;
      const added = Math.min(qty, Math.max(0, mostOf(stock) - had));
      const toCart = { label: 'View cart', onClick: () => setCartOpen(true) };
      if (!added) {
        if (!quiet) toast.warning(`${title}. ${limitReason(stock)}`, { id: `cart:${id}`, title: had ? `You already have ${had} in your cart` : 'Not added to the cart', action: toCart });
        return 0;
      }
      setCart((items) =>
        existing ? items.map((i) => (i.id === id ? { ...i, qty: had + added, stock } : i)) : [...items, { id, title, brand, price, image, qty: added, stock, addedAt: new Date().toISOString() }],
      );
      // For Trending and For You, with analytics consent only. The price in the cart is only a snapshot:
      // checkout prices every line from the server.
      homepageApi.track(id, 'cart');
      trackStep('cart', 'Added to cart', { productId: id, qty: added });
      if (quiet) return added;
      if (added < qty) toast.warning(`${title}. ${limitReason(stock)}`, { id: `cart:${id}`, title: `Added ${added}, not ${qty}`, action: toCart });
      else toast.success(title, { id: `cart:${id}`, title: 'Added to cart', action: toCart });
      return added;
    },
    [setCart],
  );

  const addItemsToCart = useCallback(
    (products: CartProduct[]) => {
      const inCart = new Set(latest.current.map((i) => i.id));
      const fresh = products.filter((p, i) => !inCart.has(p.id) && products.findIndex((q) => q.id === p.id) === i);
      const already = products.length - fresh.length;
      if (fresh.length) {
        setCart((items) => [
          ...items,
          ...fresh.filter((p) => !items.some((i) => i.id === p.id)).map(({ id, title, brand, price, image, stock }) => ({ id, title, brand, price, image, stock, qty: 1, addedAt: new Date().toISOString() })),
        ]);
        for (const p of fresh) homepageApi.track(p.id, 'cart');
        trackStep('cart', 'Added several items to cart', { count: fresh.length });
      }
      const plural = (n: number) => `${n} item${n === 1 ? '' : 's'}`;
      notify(
        fresh.length
          ? `Added ${plural(fresh.length)} to cart${already ? ` (${plural(already)} already in your cart)` : ''}`
          : 'These items are already in your cart',
        { variant: fresh.length ? 'success' : 'info', action: { label: 'View cart', onClick: () => setCartOpen(true) } },
      );
      return { added: fresh.length, already };
    },
    [setCart],
  );

  const removeFromCart = useCallback(
    (id: string) => {
      const at = latest.current.findIndex((i) => i.id === id);
      const line = latest.current[at];
      if (!line) return;
      setCart((items) => items.filter((i) => i.id !== id));
      const undo = () => setCart((items) => (items.some((i) => i.id === id) ? items : [...items.slice(0, at), line, ...items.slice(at)]));
      toast.info(line.title, { id: `cart:${id}`, title: 'Removed from cart', action: { label: 'Undo', onClick: undo } });
    },
    [setCart],
  );

  const updateQty = useCallback(
    (id: string, asked: number) => {
      if (asked <= 0) return removeFromCart(id);
      const line = latest.current.find((i) => i.id === id);
      // Nothing left at all: the cart says so, and the number is the customer's.
      const qty = Math.min(asked, mostOf(line?.stock) || asked);
      if (!line || line.qty === qty) return;
      setCart((items) => items.map((i) => (i.id === id ? { ...i, qty } : i)));
      // One toast for a row of presses.
      toast.success(`${line.title}: ${qty}`, { id: `cart:${id}`, title: 'Quantity updated', duration: 2000 });
    },
    [setCart, removeFromCart],
  );

  const clearCart = useCallback(() => setCart([]), [setCart]);
  const updatePrices = useCallback<ShopContextValue['updatePrices']>(
    (prices) => {
      const now = new Map(prices.map((p) => [p.productId, p]));
      const priceOf = (i: CartItem) => now.get(i.id)?.price ?? i.price;
      const stockOf = (i: CartItem) => now.get(i.id)?.stock ?? i.stock;
      // The same list when nothing changed, so that nothing is drawn again.
      setCart((items) => (items.every((i) => priceOf(i) === i.price && stockOf(i) === i.stock) ? items : items.map((i) => ({ ...i, price: priceOf(i), stock: stockOf(i) }))));
    },
    [setCart],
  );

  const value = useMemo<ShopContextValue>(() => {
    const cartCount = cart.reduce((n, i) => n + i.qty, 0);
    const subtotal = cart.reduce((sum, i) => sum + i.qty * i.price, 0);
    return {
      cart,
      cartCount,
      subtotal,
      cartOpen,
      setCartOpen,
      addToCart,
      addItemsToCart,
      updateQty,
      removeFromCart,
      clearCart,
      updatePrices,
      notify,
    };
  }, [cart, cartOpen, addToCart, addItemsToCart, updateQty, removeFromCart, clearCart, updatePrices]);

  return <ShopContext.Provider value={value}>{children}</ShopContext.Provider>;
}

export const useShop = (): ShopContextValue => {
  const ctx = useContext(ShopContext);
  if (!ctx) throw new Error('useShop must be used inside <ShopProvider>');
  return ctx;
};
