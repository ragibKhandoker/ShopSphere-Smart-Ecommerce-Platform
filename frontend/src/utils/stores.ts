import type { StoreTab } from '../types/store.ts';

const TABS: readonly StoreTab[] = ['products', 'categories', 'reviews', 'about'];

export const storeUrl = (slug: string, tab: StoreTab = 'products') =>
  `/store/${encodeURIComponent(slug)}${tab === 'products' ? '' : `?tab=${tab}`}`;

export const readTab = (params: URLSearchParams): StoreTab => TABS.find((t) => t === params.get('tab')) ?? 'products';

export const businessTypeLabel = (type: string) => (type === 'company' ? 'Registered business' : 'Individual seller');

/** "March 2026" */
export const memberSince = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });

/** What a seller types as their store's address, made to fit a URL. The server checks it again. */
export const toSlug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '-')
    .replace(/^-/, '')
    .slice(0, 60);
