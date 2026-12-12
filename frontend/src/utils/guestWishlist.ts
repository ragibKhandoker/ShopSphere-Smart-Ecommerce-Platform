// What a visitor wanted to save before signing in, kept in this browser until there is an account
// to put it in.

/** The product whose heart was pressed just before going to the sign-in page. */
const WANTED = 'ss_wishlist_wanted';
/** Wishlists used to live in the browser only: products saved back then, oldest first. */
const OLD_LIST = 'ss_wishlist';
const WANTED_FOR_MS = 30 * 60_000;

const read = (storage: () => Storage, key: string): unknown => {
  try {
    return JSON.parse(storage().getItem(key) ?? 'null');
  } catch {
    return null; // storage blocked, or not JSON
  }
};
const drop = (storage: () => Storage, key: string) => {
  try {
    storage().removeItem(key);
  } catch {
    /* ignore */
  }
};

export const guestWishlist = {
  want(product: { id: string; title: string }) {
    try {
      sessionStorage.setItem(WANTED, JSON.stringify({ id: product.id, title: product.title, at: Date.now() }));
    } catch {
      /* ignore: they can press the heart again after signing in */
    }
  },
  wanted(): { id: string; title: string } | null {
    const v = read(() => sessionStorage, WANTED) as { id?: unknown; title?: unknown; at?: unknown } | null;
    if (typeof v?.id !== 'string' || typeof v.title !== 'string' || typeof v.at !== 'number') return null;
    return Date.now() - v.at < WANTED_FOR_MS ? { id: v.id, title: v.title } : null;
  },
  oldList(): string[] {
    const v = read(() => localStorage, OLD_LIST);
    return Array.isArray(v) ? v.filter((id): id is string => typeof id === 'string') : [];
  },
  /** Call once everything is in the account. */
  clear() {
    drop(() => sessionStorage, WANTED);
    drop(() => localStorage, OLD_LIST);
  },
};
