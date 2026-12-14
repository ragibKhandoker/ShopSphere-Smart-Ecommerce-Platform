// The order list of the Seller Center: its filters (kept in the URL) and the words for its buttons.
import type { SellerOrder, SellerOrderFilters, SellerSettableStatus } from '../types/seller.ts';
import { FULFILLMENT_STATUSES } from './orderStatus.ts';

export const PAYMENT_FILTERS: { value: SellerOrderFilters['payment']; label: string }[] = [
  { value: 'all', label: 'All payments' },
  { value: 'paid', label: 'Paid' },
  { value: 'unpaid', label: 'Unpaid (also cancelled)' },
  { value: 'pending', label: 'Pending' },
  { value: 'failed', label: 'Failed' },
  { value: 'refunded', label: 'Refunded' },
];

export const RANGES: { value: SellerOrderFilters['range']; label: string }[] = [
  { value: 'all', label: 'Any time' },
  { value: 'today', label: 'Today' },
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: 'custom', label: 'Choose dates' },
];

export const SORTS: { value: SellerOrderFilters['sort']; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'value_high', label: 'Highest value' },
  { value: 'value_low', label: 'Lowest value' },
];

const NONE: SellerOrderFilters = { search: '', status: 'all', payment: 'all', range: 'all', from: '', to: '', sort: 'newest', page: 1 };

const pick = <T extends string>(value: string | null, options: readonly T[], fallback: T) => options.find((o) => o === value) ?? fallback;

/** What the URL asks for. Anything it can't mean counts as not there. */
export const readFilters = (params: URLSearchParams): SellerOrderFilters => {
  const range = pick(params.get('range'), RANGES.map((r) => r.value), 'all');
  const day = (name: string) => {
    const value = params.get(name) ?? '';
    return range === 'custom' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : '';
  };
  const page = Number(params.get('page'));
  return {
    search: (params.get('search') ?? '').slice(0, 80),
    status: pick(params.get('status'), ['all', ...FULFILLMENT_STATUSES], 'all'),
    payment: pick(params.get('payment'), PAYMENT_FILTERS.map((p) => p.value), 'all'),
    range,
    from: day('from'),
    to: day('to'),
    sort: pick(params.get('sort'), SORTS.map((s) => s.value), 'newest'),
    page: Number.isInteger(page) && page > 0 ? page : 1,
  };
};

/** The query string for these filters, without the ones that aren't set. */
export const writeFilters = (filters: SellerOrderFilters) => {
  const set = Object.entries(filters).filter(([name, value]) => value !== NONE[name as keyof SellerOrderFilters]);
  const query = new URLSearchParams(set.map(([name, value]) => [name, String(value)])).toString();
  return query ? `?${query}` : '';
};

export const hasFilters = (f: SellerOrderFilters) => Boolean(f.search) || f.status !== 'all' || f.payment !== 'all' || f.range !== 'all';

const STEP_LABELS: Record<SellerSettableStatus, string> = {
  confirmed: 'Confirm order',
  processing: 'Start processing',
  packed: 'Mark as packed',
  shipped: 'Mark as shipped',
  out_for_delivery: 'Update delivery',
  delivered: 'Mark as delivered',
  delivery_failed: 'Delivery failed',
};

/** What the button for the next step says. */
export const nextStepLabel = ({ status, nextStatuses }: Pick<SellerOrder, 'status' | 'nextStatuses'>) =>
  status === 'delivery_failed' ? 'Send again' : nextStatuses.length > 1 ? 'Update delivery' : STEP_LABELS[nextStatuses[0]];
