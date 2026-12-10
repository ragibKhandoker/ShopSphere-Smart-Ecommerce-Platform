import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, ReactNode, SetStateAction } from 'react';
import type { CartItem, Product } from '../types/catalog.ts';

type CartProduct = Pick<Product, 'id' | 'title' | 'brand' | 'price' | 'image'>;

/** With a `title`, the toast is a larger notice at the top of the screen (sign in / out / up). */
export interface ToastOptions {
  title?: string;
  variant?: 'success' | 'info';
  /** How long it stays, in ms. Default: 2.5 s for a plain toast, 4.5 s for a titled notice. */
  duration?: number;
}

export interface Toast extends ToastOptions {
  message: string;
  key: number;
  duration: number;
}

export interface ShopContextValue {
  cart: CartItem[];
  cartCount: number;
  subtotal: number;
  cartOpen: boolean;
  setCartOpen: Dispatch<SetStateAction<boolean>>;
  addToCart: (product: CartProduct, qty?: number) => void;
  updateQty: (id: string, qty: number) => void;
  removeFromCart: (id: string) => void;
  /** Empties the cart, e.g. after an order is placed. */
  clearCart: () => void;
  wishlist: string[];
  isWishlisted: (id: string) => boolean;
  toggleWishlist: (product: Pick<Product, 'id' | 'title'>) => void;
  toast: Toast | null;
  notify: (message: string, options?: ToastOptions) => void;
  dismissToast: () => void;
}

// Cart, wishlist and toast state, shared across the app and saved in localStorage.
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

export function ShopProvider({ children }: { children: ReactNode }) {
  const [cart, setCart] = useState<CartItem[]>(() => load<CartItem[]>('ss_cart', []));
  const [wishlist, setWishlist] = useState<string[]>(() => load<string[]>('ss_wishlist', []));
  const [cartOpen, setCartOpen] = useState(false);
  const [toast, setToast] = useState<Toast | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => {
    save('ss_cart', cart);
  }, [cart]);
  useEffect(() => {
    save('ss_wishlist', wishlist);
  }, [wishlist]);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const notify = useCallback((message: string, options: ToastOptions = {}) => {
    const duration = options.duration ?? (options.title ? 4500 : 2500);
    setToast({ ...options, message, duration, key: Date.now() });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), duration);
  }, []);

  const dismissToast = useCallback(() => {
    clearTimeout(toastTimer.current);
    setToast(null);
  }, []);

  const addToCart = useCallback(
    (product: CartProduct, qty = 1) => {
      setCart((items) => {
        const existing = items.find((i) => i.id === product.id);
        if (existing) {
          return items.map((i) => (i.id === product.id ? { ...i, qty: i.qty + qty } : i));
        }
        const { id, title, brand, price, image } = product;
        return [...items, { id, title, brand, price, image, qty }];
      });
      notify(`Added to cart: ${product.title}`);
    },
    [notify],
  );

  const updateQty = useCallback((id: string, qty: number) => {
    setCart((items) =>
      qty <= 0 ? items.filter((i) => i.id !== id) : items.map((i) => (i.id === id ? { ...i, qty } : i)),
    );
  }, []);

  const removeFromCart = useCallback((id: string) => setCart((items) => items.filter((i) => i.id !== id)), []);
  const clearCart = useCallback(() => setCart([]), []);

  const toggleWishlist = useCallback(
    (product: Pick<Product, 'id' | 'title'>) => {
      const has = wishlist.includes(product.id);
      setWishlist((ids) => (has ? ids.filter((x) => x !== product.id) : [...ids, product.id]));
      notify(has ? 'Removed from wishlist' : `Saved to wishlist: ${product.title}`);
    },
    [wishlist, notify],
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
      updateQty,
      removeFromCart,
      clearCart,
      wishlist,
      isWishlisted: (id: string) => wishlist.includes(id),
      toggleWishlist,
      toast,
      notify,
      dismissToast,
    };
  }, [cart, cartOpen, wishlist, toast, addToCart, updateQty, removeFromCart, clearCart, toggleWishlist, notify, dismissToast]);

  return <ShopContext.Provider value={value}>{children}</ShopContext.Provider>;
}

export const useShop = (): ShopContextValue => {
  const ctx = useContext(ShopContext);
  if (!ctx) throw new Error('useShop must be used inside <ShopProvider>');
  return ctx;
};
