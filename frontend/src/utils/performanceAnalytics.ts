// Performance Analytics page helpers (docs/SELLER_PERFORMANCE_ANALYTICS.md): choices, labels and series colours.
import type { BestSellerSort, CancelInitiator, PromotionFilter, TopSellerSort } from '../types/analytics.ts';
import type { ReturnStatus } from '../types/returns.ts';
import { formatPercent } from './sellerAnalytics.ts';

export const BEST_SELLER_SORTS: { value: BestSellerSort; label: string }[] = [
  { value: 'units', label: 'Most sold' },
  { value: 'revenue', label: 'Highest revenue' },
  { value: 'orders', label: 'Most ordered' },
  { value: 'growth', label: 'Fastest growing' },
];

export const TOP_SELLER_SORTS: { value: TopSellerSort; label: string }[] = [
  { value: 'revenue', label: 'Highest revenue' },
  { value: 'units', label: 'Most units' },
  { value: 'orders', label: 'Most orders' },
  { value: 'return_rate', label: 'Lowest return rate' },
  { value: 'growth', label: 'Fastest growing' },
];

export const INITIATORS: { value: CancelInitiator; label: string }[] = [
  { value: 'customer', label: 'Customers' },
  { value: 'seller', label: 'Your shop' },
  { value: 'admin', label: 'ShopSphere' },
];

export const RETURN_FILTERS: { value: ReturnStatus; label: string }[] = [
  { value: 'requested', label: 'Waiting for an answer' },
  { value: 'approved', label: 'Approved' },
  { value: 'completed', label: 'Completed' },
  { value: 'rejected', label: 'Rejected' },
];

export const PROMOTION_FILTERS: { value: PromotionFilter; label: string }[] = [
  { value: 'all', label: 'All promotions' },
  { value: 'coupon', label: 'Coupons and promo codes' },
  { value: 'campaign', label: 'Campaign prices' },
];

/** A rate that can't be worked out (nothing to divide by) shows as a dash. */
export const rateText = (n: number | null) => (n === null ? '—' : formatPercent(n));

/** Growth: null means nothing sold in the period before, so it is new rather than a percentage. */
export const growthText = (n: number | null, current: number) => (n === null ? (current > 0 ? 'New' : '—') : `${n > 0 ? '+' : ''}${formatPercent(n)}`);

export const COMPARE_MAX = 5;

/** The compared products by colour slot (null: a free slot), so a product keeps its colour while it stays chosen. */
export const compareColours = (slots: (string | null)[]) =>
  new Map(slots.flatMap((id, i) => (id ? [[id, `var(--cat-${i + 1})`] as const] : [])));

/** "1 unit", "3 units". */
export const unitsText = (n: number) => `${n.toLocaleString('en-IN')} ${n === 1 ? 'unit' : 'units'}`;
