import { CalendarDays } from 'lucide-react';
import type { KeyboardEvent } from 'react';
import type { DashboardRange } from '../../types/dashboard.ts';
import { RANGE_OPTIONS } from '../../utils/dashboard.ts';

interface DashboardDateFilterProps {
  value: DashboardRange;
  onChange: (range: DashboardRange) => void;
  disabled?: boolean;
}

// Segmented date-range control. It scopes every card, chart and figure on the dashboard.
// Works as a radio group: arrow keys move between ranges.
export default function DashboardDateFilter({ value, onChange, disabled }: DashboardDateFilterProps) {
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const i = RANGE_OPTIONS.findIndex((o) => o.value === value);
    const next = RANGE_OPTIONS[(i + step + RANGE_OPTIONS.length) % RANGE_OPTIONS.length];
    onChange(next.value);
    e.currentTarget.querySelector<HTMLButtonElement>(`[data-range="${next.value}"]`)?.focus();
  };

  return (
    <div className="dash-filter">
      <span className="dash-filter__label">
        <CalendarDays size={16} aria-hidden="true" /> Date range
      </span>
      <div className="dash-filter__options" role="radiogroup" aria-label="Date range" onKeyDown={onKeyDown}>
        {RANGE_OPTIONS.map((o) => {
          const active = o.value === value;
          return (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={active}
              tabIndex={active ? 0 : -1}
              data-range={o.value}
              className={active ? 'is-active' : ''}
              onClick={() => !active && onChange(o.value)}
              disabled={disabled}
            >
              <span className="dash-filter__long">{o.label}</span>
              <span className="dash-filter__short" aria-hidden="true">
                {o.short}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
