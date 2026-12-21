// Product Discovery Analytics page helpers (docs/PRODUCT_DISCOVERY_ANALYTICS.md): choices and labels.
import type { DiscoveryDevice, FailedSearchSort, ProductViewSort, ProductViewSource, WishlistAnalyticsSort } from '../types/discovery.ts';
import { formatPercent } from './sellerAnalytics.ts';

export const FAILED_SEARCH_SORTS: { value: FailedSearchSort; label: string }[] = [
  { value: 'frequent', label: 'Most frequent' },
  { value: 'recent', label: 'Most recent' },
  { value: 'growth', label: 'Fastest growing' },
];

export const PRODUCT_VIEW_SORTS: { value: ProductViewSort; label: string }[] = [
  { value: 'views', label: 'Most viewed' },
  { value: 'unique', label: 'Most unique views' },
  { value: 'growth', label: 'Fastest growing' },
  { value: 'conversion', label: 'Best conversion' },
  { value: 'wishlist', label: 'Most wishlisted' },
];

export const WISHLIST_SORTS: { value: WishlistAnalyticsSort; label: string }[] = [
  { value: 'active', label: 'Most wishlisted' },
  { value: 'growth', label: 'Fastest growing' },
  { value: 'additions', label: 'Most additions' },
  { value: 'sales', label: 'Most sold' },
  { value: 'stock', label: 'Lowest stock' },
];

export const DEVICES: { value: DiscoveryDevice; label: string }[] = [
  { value: 'desktop', label: 'Computer' },
  { value: 'mobile', label: 'Phone' },
  { value: 'tablet', label: 'Tablet' },
];

export const VIEW_SOURCES: { value: ProductViewSource; label: string }[] = [
  { value: 'search', label: 'Search results' },
  { value: 'category', label: 'Category and shop pages' },
  { value: 'home', label: 'Home page' },
  { value: 'recommendation', label: 'Other product pages' },
  { value: 'wishlist', label: 'Wishlists' },
  { value: 'store', label: 'Your store page' },
  { value: 'campaign', label: 'Campaigns' },
  { value: 'direct', label: 'Direct or outside links' },
  { value: 'other', label: 'Other pages' },
];

export const sourceLabel = (s: ProductViewSource) => VIEW_SOURCES.find((v) => v.value === s)?.label ?? s;
export const deviceLabel = (d: DiscoveryDevice) => DEVICES.find((v) => v.value === d)?.label ?? d;

/** A conversion estimate: a dash when nobody signed in viewed it. */
export const conversionText = (rate: number | null) => (rate === null ? '—' : formatPercent(rate));

/** "1 view", "3 views". */
export const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-IN')} ${n === 1 ? one : many}`;

/** When, in Bangladesh time: "22 Dec 2026, 3:15 pm". */
export const dhakaDateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
