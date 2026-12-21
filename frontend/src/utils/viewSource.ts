// Where a product page was opened from, for seller analytics (docs/PRODUCT_DISCOVERY_ANALYTICS.md). Only the kind of
// page is sent (search, category, home...), never the address itself. Kept in memory: a reload starts again as direct.
import type { ProductViewSource } from '../types/discovery.ts';

let current: string | null = null;
let previous: string | null = null;

/** Called on every route change (App.jsx). */
export const rememberPage = (path: string) => {
  if (path === current) return;
  previous = current;
  current = path;
};

/** The kind of page before this one. */
export const viewSource = (): ProductViewSource => {
  if (!previous) return 'direct';
  const [pathname, query = ''] = previous.split('?');
  if (pathname === '/shop') return new URLSearchParams(query).get('q') ? 'search' : 'category';
  if (pathname === '/' || pathname.startsWith('/collections/')) return 'home';
  if (pathname.startsWith('/category/') || pathname.startsWith('/brand')) return 'category';
  if (pathname.startsWith('/product/')) return 'recommendation';
  if (pathname === '/wishlist' || pathname.startsWith('/account/wishlist')) return 'wishlist';
  if (pathname.startsWith('/store/')) return 'store';
  if (pathname.startsWith('/campaigns')) return 'campaign';
  return 'other';
};
