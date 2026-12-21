import { PieChart } from 'lucide-react';
import { useState } from 'react';
import type { OrderDistribution } from '../../../types/analytics.ts';
import { formatCount } from '../../../utils/dashboard.ts';
import { FULFILLMENT_LABELS } from '../../../utils/orderStatus.ts';
import { ORDER_GROUPS, formatPercent } from '../../../utils/sellerAnalytics.ts';

const R = 70;
const STROKE = 26;
const C = 2 * Math.PI * R;

const pct = (n: number, total: number) => (total ? Math.round((n / total) * 1000) / 10 : 0);

// Donut of the seller's orders of the period by where their part is now. The legend beside it carries every
// number in words, so the colours are never the only way to read it; hovering or focusing a row picks out its slice.
export default function OrdersDonut({ data }: { data: OrderDistribution }) {
  const [active, setActive] = useState<string | null>(null);
  const groups = ORDER_GROUPS.filter((g) => data.byGroup[g.value] > 0 || ['pending', 'processing', 'shipping', 'delivered', 'cancelled'].includes(g.value));

  if (!data.total) {
    return (
      <div className="sa-empty">
        <PieChart size={22} aria-hidden="true" />
        <strong>No orders in this period</strong>
        <span>Orders of your products appear here by status once customers place them.</span>
      </div>
    );
  }

  let offset = 0;
  const slices = groups
    .filter((g) => data.byGroup[g.value] > 0)
    .map((g) => {
      const len = (data.byGroup[g.value] / data.total) * C;
      const slice = { ...g, len, offset };
      offset += len;
      return slice;
    });
  const shown = active ? groups.find((g) => g.value === active) : null;

  return (
    <div className="sa-donut">
      <svg className="sa-donut__svg" viewBox="0 0 180 180" width="180" height="180" aria-hidden="true" focusable="false">
        <circle cx="90" cy="90" r={R} className="sa-donut__track" strokeWidth={STROKE} fill="none" />
        {slices.map((s) => (
          <circle
            key={s.value}
            cx="90"
            cy="90"
            r={R}
            fill="none"
            strokeWidth={active === s.value ? STROKE + 6 : STROKE}
            className={`sa-donut__slice sa-tone--${s.value} ${active && active !== s.value ? 'is-dim' : ''}`}
            strokeDasharray={`${Math.max(s.len - (slices.length > 1 ? 1.5 : 0), 0.5)} ${C}`}
            strokeDashoffset={-s.offset}
            transform="rotate(-90 90 90)"
          />
        ))}
        <text x="90" y="86" textAnchor="middle" className="sa-donut__big">
          {formatCount(shown ? data.byGroup[shown.value] : data.total)}
        </text>
        <text x="90" y="106" textAnchor="middle" className="sa-donut__small">
          {shown ? shown.label : data.total === 1 ? 'order' : 'orders'}
        </text>
      </svg>

      <ul className="sa-legend">
        {groups.map((g) => {
          const n = data.byGroup[g.value];
          const inside = Object.entries(data.byStatus).filter(([status, count]) => count && ORDER_GROUP_OF[status] === g.value);
          return (
            <li
              key={g.value}
              tabIndex={0}
              className={`sa-legend__row ${active === g.value ? 'is-active' : ''}`}
              onMouseEnter={() => setActive(g.value)}
              onMouseLeave={() => setActive(null)}
              onFocus={() => setActive(g.value)}
              onBlur={() => setActive(null)}
              title={g.hint}
            >
              <i className={`sa-legend__key sa-tone--${g.value}`} aria-hidden="true" />
              <span className="sa-legend__name">
                {g.label}
                {inside.length > 1 && (
                  <small>{inside.map(([status, count]) => `${FULFILLMENT_LABELS[status as keyof typeof FULFILLMENT_LABELS]} ${count}`).join(' · ')}</small>
                )}
              </span>
              <span className="sa-legend__count">{formatCount(n)}</span>
              <span className="sa-legend__pct">{formatPercent(pct(n, data.total))}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const ORDER_GROUP_OF: Record<string, string> = {
  pending: 'pending',
  confirmed: 'processing',
  processing: 'processing',
  packed: 'processing',
  shipped: 'shipping',
  out_for_delivery: 'shipping',
  delivery_failed: 'delivery_failed',
  delivered: 'delivered',
  cancelled: 'cancelled',
  returned: 'returned',
};

/** The same numbers as a table (the card's "Table" view). */
export function OrdersTable({ data }: { data: OrderDistribution }) {
  return (
    <table className="dash-table">
      <thead>
        <tr>
          <th scope="col">Status</th>
          <th scope="col">Orders</th>
          <th scope="col">Share</th>
        </tr>
      </thead>
      <tbody>
        {Object.entries(data.byStatus)
          .filter(([, n]) => n)
          .map(([status, n]) => (
            <tr key={status}>
              <th scope="row">{FULFILLMENT_LABELS[status as keyof typeof FULFILLMENT_LABELS]}</th>
              <td>{formatCount(n!)}</td>
              <td>{formatPercent(pct(n!, data.total))}</td>
            </tr>
          ))}
        <tr>
          <th scope="row">All orders</th>
          <td>{formatCount(data.total)}</td>
          <td>100%</td>
        </tr>
      </tbody>
    </table>
  );
}
