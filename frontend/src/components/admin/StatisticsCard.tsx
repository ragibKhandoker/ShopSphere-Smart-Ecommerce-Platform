import { ArrowDownRight, ArrowUpRight, Minus, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Change } from '../../types/dashboard.ts';

type Tone = 'primary' | 'accent' | 'info' | 'success' | 'warning' | 'danger';

interface StatisticsCardProps {
  title: string;
  value: ReactNode;
  icon: LucideIcon;
  tone?: Tone;
  /** One line under the value, e.g. "3 waiting to be delivered". */
  hint?: ReactNode;
  /** % change vs the previous period (omit to hide). */
  change?: Change;
  /** What the change compares, e.g. "vs previous 7 days". */
  changeLabel?: string;
  loading?: boolean;
}

// Summary tile: what it is, the big number, and how it moved vs the previous period.
// The change is shown with an arrow and words as well as colour.
export default function StatisticsCard({
  title,
  value,
  icon: Icon,
  tone = 'primary',
  hint,
  change,
  changeLabel,
  loading,
}: StatisticsCardProps) {
  if (loading) {
    return (
      <div className="dash-stat" aria-hidden="true">
        <div className="dash-stat__top">
          <span className="skeleton" style={{ width: 96, height: 14, borderRadius: 6 }} />
          <span className="skeleton" style={{ width: 40, height: 40, borderRadius: 12 }} />
        </div>
        <span className="skeleton" style={{ width: '60%', height: 30, borderRadius: 8 }} />
        <span className="skeleton" style={{ width: '85%', height: 12, borderRadius: 6 }} />
      </div>
    );
  }

  return (
    <article className="dash-stat">
      <div className="dash-stat__top">
        <h3 className="dash-stat__title">{title}</h3>
        <span className={`dash-stat__icon dash-stat__icon--${tone}`} aria-hidden="true">
          <Icon size={20} />
        </span>
      </div>
      <p className="dash-stat__value">{value}</p>
      {change !== undefined && <ChangeLine change={change} label={changeLabel} />}
      {hint && <p className="dash-stat__hint">{hint}</p>}
    </article>
  );
}

function ChangeLine({ change, label }: { change: Change; label?: string }) {
  if (change === null) {
    return (
      <p className="dash-change dash-change--flat">
        <Minus size={14} aria-hidden="true" />
        <span>No data for {label ? label.replace(/^.*vs /, '') : 'the previous period'}</span>
      </p>
    );
  }
  const dir = change > 0 ? 'up' : change < 0 ? 'down' : 'flat';
  const Icon = dir === 'up' ? ArrowUpRight : dir === 'down' ? ArrowDownRight : Minus;
  const words = dir === 'up' ? 'Up' : dir === 'down' ? 'Down' : 'No change';
  return (
    <p className={`dash-change dash-change--${dir}`}>
      <span className="dash-change__pill">
        <Icon size={14} aria-hidden="true" />
        <span className="sr-only">{words}</span>
        {dir === 'flat' ? '0%' : `${Math.abs(change).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`}
      </span>
      {label && <span className="dash-change__label">{label}</span>}
    </p>
  );
}
