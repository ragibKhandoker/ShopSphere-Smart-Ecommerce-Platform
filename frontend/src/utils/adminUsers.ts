// Labels and URL helpers for the admin user list (/admin/users). The server checks every value again.
import type { AccountStatus, AdminUserSortBy, AdminUserSortOrder, LastLoginFilter, RegisteredWithin } from '../types/adminUser.ts';
import type { UserRole } from '@shopsphere/shared';

export const PAGE_SIZES = [10, 20, 50, 100] as const;
export const DEFAULT_PAGE_SIZE = 20;

export const ROLE_LABELS: Record<UserRole, string> = { customer: 'Customer', seller: 'Seller', admin: 'Admin' };
export const ROLES = Object.keys(ROLE_LABELS) as UserRole[];

export const STATUS_LABELS: Record<AccountStatus, string> = { active: 'Active', blocked: 'Blocked' };
export const STATUS_FILTERS: ('all' | AccountStatus)[] = ['all', 'active', 'blocked'];

export const REGISTERED_LABELS: Record<RegisteredWithin, string> = {
  all: 'Any time',
  today: 'Today',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  '90d': 'Last 90 days',
  custom: 'Custom range…',
};
export const REGISTERED = Object.keys(REGISTERED_LABELS) as RegisteredWithin[];

export const LAST_LOGIN_LABELS: Record<LastLoginFilter, string> = {
  all: 'Any time',
  recent: 'Active in the last 7 days',
  inactive7: 'Not signed in for 7+ days',
  inactive30: 'Not signed in for 30+ days',
  never: 'Never signed in',
};
export const LAST_LOGINS = Object.keys(LAST_LOGIN_LABELS) as LastLoginFilter[];

/** One choice in the sort menu: "createdAt:desc" and so on. */
export const SORTS: { value: `${AdminUserSortBy}:${AdminUserSortOrder}`; label: string }[] = [
  { value: 'createdAt:desc', label: 'Newest registered' },
  { value: 'createdAt:asc', label: 'Oldest registered' },
  { value: 'name:asc', label: 'Name A–Z' },
  { value: 'name:desc', label: 'Name Z–A' },
  { value: 'lastLoginAt:desc', label: 'Last login: most recent' },
  { value: 'lastLoginAt:asc', label: 'Last login: oldest' },
  { value: 'id:asc', label: 'User ID: ascending' },
  { value: 'id:desc', label: 'User ID: descending' },
];
export const DEFAULT_SORT = 'createdAt:desc';

/** The first order a column sorts in when its header is clicked. */
export const FIRST_ORDER: Record<AdminUserSortBy, AdminUserSortOrder> = { name: 'asc', createdAt: 'desc', lastLoginAt: 'desc', id: 'asc' };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const isDay = (v: string | null): v is string => Boolean(v) && DAY.test(v as string) && !Number.isNaN(Date.parse(v as string));

export const oneOf = <T extends string>(list: readonly T[], v: string | null, fallback: T): T =>
  v !== null && (list as readonly string[]).includes(v) ? (v as T) : fallback;

/** The short form of an id shown in the list; search accepts it (6+ last characters). */
export const shortId = (id: string) => id.slice(-8).toUpperCase();

/** Today in the shop's time zone (Bangladesh), YYYY-MM-DD, the latest a date filter can pick. */
export const todayInShop = () => new Date(Date.now() + 6 * 3_600_000).toISOString().slice(0, 10);
