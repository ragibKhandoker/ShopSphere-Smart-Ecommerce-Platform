// Seller Store Analytics page helpers: the date ranges, labels and colours (docs/SELLER_ANALYTICS.md).
import type { AnalyticsOrderGroup, AnalyticsQuery, AnalyticsRange, TopProductSort } from '../types/analytics.ts';

export const ANALYTICS_RANGES: { value: AnalyticsRange; label: string }[] = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
  { value: 'this_month', label: 'This month' },
  { value: 'last_month', label: 'Last month' },
  { value: 'this_year', label: 'This year' },
  { value: 'custom', label: 'Custom range' },
];

/** The product discovery pages also offer all time: from the first search, view or wishlist event still kept. */
export const DISCOVERY_RANGES: { value: AnalyticsRange; label: string }[] = [...ANALYTICS_RANGES.slice(0, -1), { value: 'all', label: 'All time' }, ANALYTICS_RANGES.at(-1)!];

export const TOP_PRODUCT_SORTS: { value: TopProductSort; label: string }[] = [
  { value: 'revenue', label: 'Revenue' },
  { value: 'units', label: 'Units sold' },
  { value: 'orders', label: 'Orders' },
];

/** Longest custom range the server accepts, in days. */
export const MAX_CUSTOM_DAYS = 731;
const DHAKA_MS = 6 * 3_600_000;
const DAY_MS = 86_400_000;

/** Today in Bangladesh, YYYY-MM-DD. */
export const dhakaToday = () => new Date(Date.now() + DHAKA_MS).toISOString().slice(0, 10);

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (s: string | null): s is string => !!s && DAY.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);

/** The range in the page's URL, or the last 30 days when it is missing or not valid (or not one of `ranges`). */
export const queryFromParams = (params: URLSearchParams, ranges = ANALYTICS_RANGES): AnalyticsQuery => {
  const range = params.get('range') as AnalyticsRange | null;
  if (range === 'custom') {
    const from = params.get('from');
    const to = params.get('to');
    if (isDay(from) && isDay(to) && !customRangeError(from, to)) return { range, from, to };
    return { range: '30d' };
  }
  return { range: ranges.some((r) => r.value === range) ? range! : '30d' };
};

/** Why a custom range can't be used, or ''. The server checks the same. */
export const customRangeError = (from: string, to: string) => {
  if (!isDay(from) || !isDay(to)) return 'Choose a start and an end date.';
  if (from > to) return 'The start date must be on or before the end date.';
  if (to > dhakaToday()) return 'The end date can’t be in the future.';
  if ((Date.parse(to) - Date.parse(from)) / DAY_MS + 1 > MAX_CUSTOM_DAYS) return 'Choose a range of up to 2 years.';
  return '';
};

const dayFmt = (day: string, opts: Intl.DateTimeFormatOptions) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { timeZone: 'UTC', ...opts });

/** "12 Dec 2026", or "1 – 7 Dec 2026", "28 Nov – 4 Dec 2026", "Dec 2025 – Jan 2026". */
export const formatDayRange = (first: string, last: string) => {
  if (first === last) return dayFmt(first, { day: 'numeric', month: 'short', year: 'numeric' });
  const sameYear = first.slice(0, 4) === last.slice(0, 4);
  const sameMonth = sameYear && first.slice(5, 7) === last.slice(5, 7);
  const start = dayFmt(first, sameMonth ? { day: 'numeric' } : sameYear ? { day: 'numeric', month: 'short' } : { day: 'numeric', month: 'short', year: 'numeric' });
  return `${start} – ${dayFmt(last, { day: 'numeric', month: 'short', year: 'numeric' })}`;
};

export const ORDER_GROUPS: { value: AnalyticsOrderGroup; label: string; hint: string }[] = [
  { value: 'pending', label: 'Pending', hint: 'Waiting for you to confirm' },
  { value: 'processing', label: 'Processing', hint: 'Confirmed, being prepared or packed' },
  { value: 'shipping', label: 'Shipping', hint: 'Shipped or out for delivery' },
  { value: 'delivery_failed', label: 'Delivery failed', hint: 'The courier couldn’t deliver it' },
  { value: 'delivered', label: 'Delivered', hint: 'Delivered to the customer' },
  { value: 'cancelled', label: 'Cancelled', hint: 'Cancelled by the customer, you or ShopSphere' },
  { value: 'returned', label: 'Returned', hint: 'Sent back after delivery' },
];

/** % with one decimal at most. */
export const formatPercent = (n: number) => `${n.toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;
