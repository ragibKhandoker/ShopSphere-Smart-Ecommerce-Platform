import { CalendarRange, SlidersHorizontal } from 'lucide-react';
import type { NotificationStats, NotificationStatus } from '../../types/notification.ts';
import {
  CATEGORY_OPTIONS,
  isFiltered,
  OCCASIONAL_CATEGORIES,
  STATUS_OPTIONS,
  todayInDhaka,
  type NotificationFilters as Filters,
  type NotificationSort,
} from '../../utils/notifications.ts';
import NotificationSearch from './NotificationSearch.tsx';

interface NotificationFiltersProps {
  filters: Filters;
  stats: NotificationStats | null;
  /** Products and Marketplace: always for sellers, for others only when they have such notifications. */
  showAllCategories: boolean;
  onChange: (changes: Partial<Filters>, replace?: boolean) => void;
  onClear: () => void;
}

/** Read or not, search, days, sorting and the type tabs. All of them work together. */
export default function NotificationFilters({ filters, stats, showAllCategories, onChange, onClear }: NotificationFiltersProps) {
  const { status, category, search, sort, from, to } = filters;
  const today = todayInDhaka();
  const statusCount = (s: NotificationStatus) => (s === 'all' ? stats?.total : stats?.[s]) ?? 0;
  const categories = CATEGORY_OPTIONS.filter(
    ([value]) => value === 'all' || value === category || showAllCategories || !OCCASIONAL_CATEGORIES.includes(value) || Boolean(stats?.byCategory[value]),
  );

  return (
    <div className="ntf-filters">
      <div className="ntf-filters__row">
        <div className="admin-filters ntf-status" role="group" aria-label="Read or unread">
          {STATUS_OPTIONS.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={status === value} className={status === value ? 'is-active' : ''} onClick={() => onChange({ status: value })}>
              {label}
              <span>{statusCount(value)}</span>
            </button>
          ))}
        </div>
        <NotificationSearch value={search} onSearch={(text) => onChange({ search: text }, true)} />
      </div>

      <div className="ntf-filters__row ntf-filters__row--secondary">
        <div className="ntf-dates" role="group" aria-labelledby="ntf-dates-label">
          <span id="ntf-dates-label" className="ntf-dates__label">
            <CalendarRange size={15} aria-hidden="true" /> Date range
          </span>
          <div className="ntf-dates__inputs">
            <input type="date" value={from} max={to || today} onChange={(e) => onChange({ from: e.target.value })} aria-label="From" />
            <span aria-hidden="true">–</span>
            <input type="date" value={to} min={from || undefined} max={today} onChange={(e) => onChange({ to: e.target.value })} aria-label="To" />
          </div>
        </div>
        <label className="ntf-select">
          <span>Sort</span>
          <select value={sort} onChange={(e) => onChange({ sort: e.target.value as NotificationSort })} aria-label="Sort notifications">
            <option value="newest">Newest first</option>
            <option value="oldest">Oldest first</option>
          </select>
        </label>
        {isFiltered(filters) && (
          <button type="button" className="so-clear ntf-filters__clear" onClick={onClear}>
            <SlidersHorizontal size={14} aria-hidden="true" /> Clear filters
          </button>
        )}
      </div>

      <div className="ntf-categories" role="group" aria-label="Type of notification">
        {categories.map(([value, label]) => (
          <button key={value} type="button" aria-pressed={category === value} className={category === value ? 'is-active' : ''} onClick={() => onChange({ category: value })}>
            {label}
            {value !== 'all' && Boolean(stats?.byCategory[value]) && <span>{stats?.byCategory[value]}</span>}
          </button>
        ))}
      </div>
    </div>
  );
}
