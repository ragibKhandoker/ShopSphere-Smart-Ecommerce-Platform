import type { MoneyFigures } from '../../../types/analytics.ts';
import type { Change } from '../../../types/dashboard.ts';
import { formatPrice } from '../../../utils/format.js';
import { formatPercent } from '../../../utils/sellerAnalytics.ts';

type Key = 'grossSales' | 'discounts' | 'refunds' | 'sellerRevenue' | 'platformFees' | 'otherDeductions' | 'netEarnings';
type Kind = 'start' | 'minus' | 'total';

export const BREAKDOWN_ROWS: { key: Key; label: string; kind: Kind; help: string }[] = [
  { key: 'grossSales', label: 'Gross sales', kind: 'start', help: 'Your items in paid orders, at the price they sold for' },
  { key: 'discounts', label: 'Discounts', kind: 'minus', help: 'Your share of coupons customers used' },
  { key: 'refunds', label: 'Refunds', kind: 'minus', help: 'Items given back to customers after they paid' },
  { key: 'sellerRevenue', label: 'Seller revenue', kind: 'total', help: 'What customers paid for your items and kept' },
  { key: 'platformFees', label: 'Platform fees', kind: 'minus', help: 'ShopSphere commission recorded on each order' },
  { key: 'otherDeductions', label: 'Other deductions', kind: 'minus', help: 'No other charges exist on ShopSphere today' },
  { key: 'netEarnings', label: 'Net earnings', kind: 'total', help: 'What you earn after the platform fee' },
];

const change = (cur: number, prev: number): Change => (prev === 0 ? (cur === 0 ? 0 : null) : Math.round(((cur - prev) / prev) * 1000) / 10);

// From gross sales down to net earnings: each deduction as a step of a waterfall, so the bars always add up.
export function BreakdownChart({ money }: { money: MoneyFigures }) {
  const base = money.grossSales || 1;
  let level = money.grossSales;
  return (
    <ul className="sa-fall" aria-label="Gross sales to net earnings">
      {BREAKDOWN_ROWS.map((r) => {
        const v = money[r.key];
        let left = 0;
        let width = 0;
        if (r.kind === 'start' || r.kind === 'total') {
          width = v / base;
          level = v;
        } else {
          width = Math.min(v, level) / base;
          left = (level - Math.min(v, level)) / base;
          level -= Math.min(v, level);
        }
        return (
          <li key={r.key} className={`sa-fall__row sa-fall__row--${r.kind}`}>
            <span className="sa-fall__label">{r.label}</span>
            <span className="sa-fall__track" aria-hidden="true">
              <span className="sa-fall__bar" style={{ left: `${left * 100}%`, width: v ? `max(${width * 100}%, 2px)` : 0 }} />
            </span>
            <span className="sa-fall__value">
              {r.kind === 'minus' && v ? '−' : ''}
              {formatPrice(v)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/** Each line for the period and the one before, with the change. */
export function BreakdownTable({ current, previous, previousLabel }: { current: MoneyFigures; previous: MoneyFigures; previousLabel: string }) {
  return (
    <table className="dash-table sa-breakdown-table">
      <thead>
        <tr>
          <th scope="col">Line</th>
          <th scope="col">This period</th>
          <th scope="col">{previousLabel}</th>
          <th scope="col">Change</th>
        </tr>
      </thead>
      <tbody>
        {BREAKDOWN_ROWS.map((r) => {
          const c = change(current[r.key], previous[r.key]);
          return (
            <tr key={r.key} className={r.kind === 'total' ? 'is-total' : ''}>
              <th scope="row">
                {r.label}
                <small>{r.help}</small>
              </th>
              <td>
                {r.kind === 'minus' && current[r.key] ? '−' : ''}
                {formatPrice(current[r.key])}
              </td>
              <td>
                {r.kind === 'minus' && previous[r.key] ? '−' : ''}
                {formatPrice(previous[r.key])}
              </td>
              <td className={`sa-delta ${c === null ? '' : c > 0 ? 'is-up' : c < 0 ? 'is-down' : ''}`}>{c === null ? 'New' : c === 0 ? '—' : `${c > 0 ? '+' : '−'}${formatPercent(Math.abs(c))}`}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
