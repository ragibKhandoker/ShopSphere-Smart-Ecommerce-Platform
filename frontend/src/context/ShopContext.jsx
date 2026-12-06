import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';

// Cart, wishlist and toast state, shared across the app and saved in localStorage.
const ShopContext = createContext(null);

const load = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};

// Storage can be unavailable (private mode, blocked third-party storage): never crash on it.
const save = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
};

export function ShopProvider({ children }) {
  const [cart, setCart] = useState(() => load('ss_cart', []));
  const [wishlist, setWishlist] = useState(() => load('ss_wishlist', []));
  const [cartOpen, setCartOpen] = useState(false);
  const [toast, setToast] = useState(null);
  const toastTimer = useRef();

  useEffect(() => {
    save('ss_cart', cart);
  }, [cart]);
  useEffect(() => {
    save('ss_wishlist', wishlist);
  }, [wishlist]);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const notify = useCallback((message) => {
    setToast({ message, key: Date.now() });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 2500);
  }, []);

  const addToCart = useCallback(
    (product, qty = 1) => {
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

  const updateQty = useCallback((id, qty) => {
    setCart((items) =>
      qty <= 0 ? items.filter((i) => i.id !== id) : items.map((i) => (i.id === id ? { ...i, qty } : i)),
    );
  }, []);

  const removeFromCart = useCallback((id) => setCart((items) => items.filter((i) => i.id !== id)), []);

  const toggleWishlist = useCallback(
    (product) => {
      const has = wishlist.includes(product.id);
      setWishlist((ids) => (has ? ids.filter((x) => x !== product.id) : [...ids, product.id]));
      notify(has ? 'Removed from wishlist' : `Saved to wishlist: ${product.title}`);
    },
    [wishlist, notify],
  );

  const value = useMemo(() => {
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
      wishlist,
      isWishlisted: (id) => wishlist.includes(id),
      toggleWishlist,
      toast,
      notify,
    };
  }, [cart, cartOpen, wishlist, toast, addToCart, updateQty, removeFromCart, toggleWishlist, notify]);

  return <ShopContext.Provider value={value}>{children}</ShopContext.Provider>;
}

export const useShop = () => {
  const ctx = useContext(ShopContext);
  if (!ctx) throw new Error('useShop must be used inside <ShopProvider>');
  return ctx;
};
