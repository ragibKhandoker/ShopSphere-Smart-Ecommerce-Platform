import { Search, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { SellerOrderCounts, SellerOrderFilters as Filters } from '../../../types/seller.ts';
import { FULFILLMENT_LABELS, FULFILLMENT_STATUSES } from '../../../utils/orderStatus.ts';
import { PAYMENT_FILTERS, RANGES, SORTS } from '../../../utils/sellerOrders.ts';

interface SellerOrderFiltersProps {
  filters: Filters;
  counts: SellerOrderCounts;
  /** Any of search, status, payment and date is set. */
  active: boolean;
  onChange: (changes: Partial<Filters>) => void;
  onClear: () => void;
}

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Dhaka' });

export default function SellerOrderFilters({ filters, counts, active, onChange, onClear }: SellerOrderFiltersProps) {
  const [text, setText] = useState(filters.search);
  // Cleared, or the browser's back button.
  useEffect(() => setText(filters.search), [filters.search]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    onChange({ search: text.trim() });
  };
  const all = Object.values(counts).reduce((a, b) => a + b, 0);

  return (
    <div className="so-filters">
      <form className="seller-search" onSubmit={submit} role="search">
        <Search size={16} aria-hidden="true" />
        <input
          type="search"
          placeholder="Order number, customer or product"
          aria-label="Search your orders"
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={80}
        />
        {text && (
          <button
            type="button"
            className="seller-search__clear"
            aria-label="Clear search"
            onClick={() => {
              setText('');
              onChange({ search: '' });
            }}
          >
            <X size={15} />
          </button>
        )}
      </form>

      <label className="so-select">
        <span>Status</span>
        <select value={filters.status} onChange={(e) => onChange({ status: e.target.value as Filters['status'] })}>
          <option value="all">All orders ({all})</option>
          {FULFILLMENT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {FULFILLMENT_LABELS[s]} ({counts[s] ?? 0})
            </option>
          ))}
        </select>
      </label>
      <label className="so-select">
        <span>Payment</span>
        <select value={filters.payment} onChange={(e) => onChange({ payment: e.target.value as Filters['payment'] })}>
          {PAYMENT_FILTERS.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="so-select">
        <span>Ordered</span>
        <select value={filters.range} onChange={(e) => onChange({ range: e.target.value as Filters['range'], from: '', to: '' })}>
          {RANGES.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="so-select">
        <span>Sort by</span>
        <select value={filters.sort} onChange={(e) => onChange({ sort: e.target.value as Filters['sort'] })}>
          {SORTS.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>

      {filters.range === 'custom' && (
        <div className="so-dates">
          <label>
            <span>From</span>
            <input type="date" value={filters.from} max={filters.to || today()} onChange={(e) => onChange({ from: e.target.value })} />
          </label>
          <label>
            <span>To</span>
            <input type="date" value={filters.to} min={filters.from || undefined} max={today()} onChange={(e) => onChange({ to: e.target.value })} />
          </label>
        </div>
      )}
      {active && (
        <button type="button" className="so-clear" onClick={onClear}>
          <SlidersHorizontal size={14} aria-hidden="true" /> Clear filters
        </button>
      )}
    </div>
  );
}
