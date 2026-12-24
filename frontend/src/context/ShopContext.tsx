import type { CurrentPrice } from '@shopsphere/shared';
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import { homepageApi } from '../api/homepageApi.ts';
import useCartSync from '../hooks/useCartSync.ts';
import type { CartItem, Product } from '../types/catalog.ts';
import { trackStep } from '../monitoring/sentry.ts';
import { toast, type ToastOptions, type ToastType } from '../utils/toast.ts';

type CartProduct = Pick<Product, 'id' | 'title' | 'brand' | 'price' | 'image'>;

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
  addToCart: (product: CartProduct, qty?: number) => void;
  /**
   * Several products at once (Frequently Bought Together), one of each. Products already in the cart are
   * left as they are, not added twice. Says what happened in one notice and returns the counts.
   */
  addItemsToCart: (products: CartProduct[]) => { added: number; already: number };
  updateQty: (id: string, qty: number) => void;
  removeFromCart: (id: string) => void;
  /** Empties the cart, e.g. after an order is placed. */
  clearCart: () => void;
  /** Prices changed since the products were added. `prices` is what the server says now. */
  updatePrices: (prices: CurrentPrice[]) => void;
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
/** Lines from before `addedAt` was kept count from now. */
const loadCart = () => load<CartItem[]>(CART, []).map((i) => (i.addedAt ? i : { ...i, addedAt: new Date().toISOString() }));

export function ShopProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<CartItem[]>(loadCart);
  const [cartOpen, setCartOpen] = useState(false);

  useEffect(() => {
    save(CART, cart);
  }, [cart]);
  // Changed in another tab: without this, the next change here would undo it.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => e.key === CART && setCart(loadCart());
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  useCartSync(cart, setCart);

  const addToCart = useCallback(
    (product: CartProduct, qty = 1) => {
      setCart((items) => {
        const existing = items.find((i) => i.id === product.id);
        if (existing) {
          return items.map((i) => (i.id === product.id ? { ...i, qty: i.qty + qty } : i));
        }
        const { id, title, brand, price, image } = product;
        return [...items, { id, title, brand, price, image, qty, addedAt: new Date().toISOString() }];
      });
      // For Trending and For You, with analytics consent only. The price in the cart is only a snapshot:
      // checkout prices every line from the server.
      homepageApi.track(product.id, 'cart');
      trackStep('cart', 'Added to cart', { productId: product.id, qty });
      toast.success(product.title, { id: `cart:${product.id}`, title: 'Added to cart', action: { label: 'View cart', onClick: () => setCartOpen(true) } });
    },
    [],
  );

  const addItemsToCart = useCallback(
    (products: CartProduct[]) => {
      const inCart = new Set(cart.map((i) => i.id));
      const fresh = products.filter((p, i) => !inCart.has(p.id) && products.findIndex((q) => q.id === p.id) === i);
      const already = products.length - fresh.length;
      if (fresh.length) {
        setCart((items) => [
          ...items,
          ...fresh.filter((p) => !items.some((i) => i.id === p.id)).map(({ id, title, brand, price, image }) => ({ id, title, brand, price, image, qty: 1, addedAt: new Date().toISOString() })),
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
    [cart],
  );

  const removeFromCart = useCallback(
    (id: string) => {
      const at = cart.findIndex((i) => i.id === id);
      const line = cart[at];
      if (!line) return;
      setCart((items) => items.filter((i) => i.id !== id));
      const undo = () => setCart((items) => (items.some((i) => i.id === id) ? items : [...items.slice(0, at), line, ...items.slice(at)]));
      toast.info(line.title, { id: `cart:${id}`, title: 'Removed from cart', action: { label: 'Undo', onClick: undo } });
    },
    [cart],
  );

  const updateQty = useCallback(
    (id: string, qty: number) => {
      if (qty <= 0) return removeFromCart(id);
      const line = cart.find((i) => i.id === id);
      if (!line || line.qty === qty) return;
      setCart((items) => items.map((i) => (i.id === id ? { ...i, qty } : i)));
      // One toast for a row of presses.
      toast.success(`${line.title}: ${qty}`, { id: `cart:${id}`, title: 'Quantity updated', duration: 2000 });
    },
    [cart, removeFromCart],
  );

  const clearCart = useCallback(() => setCart([]), []);
  const updatePrices = useCallback((prices: CurrentPrice[]) => {
    const now = new Map(prices.map((p) => [p.productId, p.price]));
    const priceOf = (i: CartItem) => now.get(i.id) ?? i.price;
    // The same list when nothing changed, so that nothing is drawn again.
    setCart((items) => (items.every((i) => priceOf(i) === i.price) ? items : items.map((i) => ({ ...i, price: priceOf(i) }))));
  }, []);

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
