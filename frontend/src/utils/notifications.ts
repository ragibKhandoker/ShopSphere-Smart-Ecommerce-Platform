// Labels and filters of the notification history (pages/NotificationHistoryPage.tsx).
import type { Notification, NotificationCategory, NotificationStatus } from '../types/notification.ts';
import { timeAgo } from './relativeTime.ts';

export const STATUS_OPTIONS: [NotificationStatus, string][] = [
  ['all', 'All notifications'],
  ['unread', 'Unread'],
  ['read', 'Read'],
];

export const CATEGORY_LABELS: Record<NotificationCategory, string> = {
  orders: 'Orders',
  payments: 'Payments',
  account: 'Account & Security',
  promotions: 'Promotions',
  system: 'System Updates',
  products: 'Products',
  marketplace: 'Marketplace',
};

/** In the order of the tabs. The last two are shown only to those who get them (mostly sellers). */
export const CATEGORY_OPTIONS: [NotificationCategory | 'all', string][] = [['all', 'All types'], ...(Object.entries(CATEGORY_LABELS) as [NotificationCategory, string][])];
export const OCCASIONAL_CATEGORIES: NotificationCategory[] = ['products', 'marketplace'];

export const PAGE_SIZES = [10, 20, 50] as const;
export type PageSize = (typeof PAGE_SIZES)[number];

export type NotificationSort = 'newest' | 'oldest';

export interface NotificationFilters {
  status: NotificationStatus;
  category: NotificationCategory | 'all';
  search: string;
  sort: NotificationSort;
  /** YYYY-MM-DD, '' for none. Both days are included. */
  from: string;
  to: string;
  page: number;
  limit: PageSize;
}

export const DEFAULT_FILTERS: NotificationFilters = { status: 'all', category: 'all', search: '', sort: 'newest', from: '', to: '', page: 1, limit: 10 };

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const oneOf = <T extends string>(value: string | null, options: [T, string][]) => options.find(([o]) => o === value)?.[0] ?? options[0][0];
const day = (value: string | null) => (value && DAY_RE.test(value) && !Number.isNaN(Date.parse(value)) ? value : '');

/** The filters in a link. Anything the page doesn't know becomes its default, so an old or edited link still works. */
export const readFilters = (params: URLSearchParams): NotificationFilters => {
  let [from, to] = [day(params.get('from')), day(params.get('to'))];
  if (from && to && from > to) [from, to] = [to, from];
  const limit = Number(params.get('limit'));
  return {
    status: oneOf(params.get('status'), STATUS_OPTIONS),
    category: oneOf(params.get('category'), CATEGORY_OPTIONS),
    search: (params.get('search') ?? '').slice(0, 80),
    sort: params.get('sort') === 'oldest' ? 'oldest' : 'newest',
    from,
    to,
    page: Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1),
    limit: (PAGE_SIZES as readonly number[]).includes(limit) ? (limit as PageSize) : DEFAULT_FILTERS.limit,
  };
};

/** Only what differs from the defaults, so a plain link stays plain. */
export const filtersToQuery = (filters: NotificationFilters) => {
  const q = new URLSearchParams();
  for (const key of Object.keys(DEFAULT_FILTERS) as (keyof NotificationFilters)[]) {
    if (filters[key] !== DEFAULT_FILTERS[key]) q.set(key, String(filters[key]));
  }
  return q.toString();
};

/** Search, read state, type or days: what can make the list come out empty. */
export const isFiltered = ({ status, category, search, from, to }: NotificationFilters) =>
  status !== 'all' || category !== 'all' || search !== '' || from !== '' || to !== '';

/** Today in Bangladesh, as the server counts days. */
export const todayInDhaka = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });

/** "Just now", "5 minutes ago", "Yesterday". */
export const relativeTime = (iso: string) => {
  const text = timeAgo(iso);
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** The words of the button that opens what a notification is about. null when there is nothing to open. */
export const actionLabel = ({ type, category, link, details }: Notification): string | null => {
  if (!link) return null;
  if (link.includes('tour=start')) return 'Start the tour';
  if (link.startsWith('/admin/orders')) return 'Manage order';
  if (link.startsWith('/admin/cancellations')) return 'Review request';
  if (type === 'contact_inquiry') return 'Open the inquiry';
  if (type === 'chat_flag') return 'Open the review';
  if (type === 'order_shipped' && details?.trackingNumber) return 'Track order';
  if (category === 'orders' || category === 'payments') return 'View order';
  if (type === 'security_alert') return 'Review security';
  if (link.startsWith('/account/coupons')) return 'View coupons';
  if (link.startsWith('/account/refer-a-friend')) return 'View referrals';
  if (category === 'account') return 'View account';
  if (type === 'promotion') return 'View offer';
  if (type === 'new_review') return 'Read review';
  if (type === 'new_follower') return 'View shop';
  if (type === 'new_message') return 'Open chat';
  if (type === 'new_question') return 'Answer question';
  if (type === 'question_answered') return 'See answer';
  if (type === 'back_in_stock' || type === 'price_drop') return 'Shop now';
  if (type === 'saved_low_stock') return 'View product';
  if (type === 'product_deleted') return 'View products';
  if (type === 'low_stock' || type === 'out_of_stock') return 'Update stock';
  if (category === 'products' && link.startsWith('/seller/products/')) return 'View product';
  if (link === '/seller') return 'Open Seller Center';
  if (link === '/shop') return 'Start shopping';
  return 'View details';
};

/** A second button: after a delivery, the customer can review what they bought. */
export const secondaryAction = ({ type, link }: Notification): { label: string; to: string } | null =>
  type === 'order_delivered' && link?.startsWith('/my-orders/') ? { label: 'Rate your purchase', to: `${link}#items` } : null;

/** "Pathao · PTH-77881" for a shipped order, when the seller gave them. */
export const trackingText = ({ details }: Notification) =>
  [details?.courier, details?.trackingNumber].filter(Boolean).join(' · ') || null;
