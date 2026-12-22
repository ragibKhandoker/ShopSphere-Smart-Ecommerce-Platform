import { CalendarDays } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import type { AnalyticsQuery, AnalyticsRange } from '../../../types/analytics.ts';
import { ANALYTICS_RANGES, customRangeError, dhakaToday } from '../../../utils/sellerAnalytics.ts';

interface Props {
  value: AnalyticsQuery;
  onChange: (query: AnalyticsQuery) => void;
  disabled?: boolean;
  /** The periods to offer; the product discovery pages add all time. */
  ranges?: { value: AnalyticsRange; label: string }[];
}

// Period of the whole page: a preset, or two dates (Bangladesh days) for a custom range.
export default function AnalyticsDateFilter({ value, onChange, disabled, ranges = ANALYTICS_RANGES }: Props) {
  const range = value.range ?? '30d';
  const [picking, setPicking] = useState(range === 'custom');
  const today = dhakaToday();
  const [from, setFrom] = useState(value.from ?? today);
  const [to, setTo] = useState(value.to ?? today);
  const [error, setError] = useState('');
  const selectId = useId();
  const errorId = useId();

  useEffect(() => {
    setPicking(range === 'custom');
    if (value.from) setFrom(value.from);
    if (value.to) setTo(value.to);
  }, [range, value.from, value.to]);

  const choose = (next: AnalyticsRange) => {
    setError('');
    if (next === 'custom') {
      setPicking(true);
      return;
    }
    setPicking(false);
    onChange({ range: next });
  };

  const apply = (e: FormEvent) => {
    e.preventDefault();
    const problem = customRangeError(from, to);
    setError(problem);
    if (!problem) onChange({ range: 'custom', from, to });
  };

  return (
    <div className="sa-filter">
      <label className="sa-filter__label" htmlFor={selectId}>
        <CalendarDays size={16} aria-hidden="true" /> Period
      </label>
      <select id={selectId} className="sa-filter__select" value={picking ? 'custom' : range} onChange={(e) => choose(e.target.value as AnalyticsRange)} disabled={disabled}>
        {ranges.map((r) => (
          <option key={r.value} value={r.value}>
            {r.label}
          </option>
        ))}
      </select>
      {picking && (
        <form className="sa-filter__custom" onSubmit={apply} noValidate>
          <label>
            <span>From</span>
            <input type="date" value={from} max={today} onChange={(e) => setFrom(e.target.value)} aria-invalid={!!error} aria-describedby={error ? errorId : undefined} required />
          </label>
          <label>
            <span>To</span>
            <input type="date" value={to} min={from} max={today} onChange={(e) => setTo(e.target.value)} aria-invalid={!!error} aria-describedby={error ? errorId : undefined} required />
          </label>
          <button type="submit" className="btn btn--primary btn--sm" disabled={disabled}>
            Apply
          </button>
          {error && (
            <p id={errorId} className="sa-filter__error" role="alert">
              {error}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
