import { TrendingUp } from 'lucide-react';
import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import useElementWidth from '../../hooks/useElementWidth.ts';
import type { BucketUnit, SalesPoint } from '../../types/dashboard.ts';
import { bucketLabel, bucketTick, formatCount, formatTakaCompact, niceTicks, tickIndexes } from '../../utils/dashboard.ts';
import { formatPrice } from '../../utils/format.js';

const HEIGHT = 280;
const M = { top: 18, right: 18, bottom: 34, left: 58 };

interface SalesChartProps {
  points: SalesPoint[];
  unit: BucketUnit;
}

// Line chart of paid revenue over time. A crosshair follows the pointer (or arrow keys)
// and snaps to the nearest day/week/month, with a tooltip showing revenue and paid orders.
export default function SalesChart({ points, unit }: SalesChartProps) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const [active, setActive] = useState<number | null>(null);

  const n = points.length;
  const innerW = Math.max(width - M.left - M.right, 10);
  const innerH = HEIGHT - M.top - M.bottom;
  const max = Math.max(0, ...points.map((p) => p.revenue));
  // With no sales yet, show a sensible taka scale rather than ৳1, ৳2, ৳3.
  const ticks = niceTicks(max || 4000, 4);
  const top = ticks[ticks.length - 1] || 1;

  const x = (i: number) => M.left + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const y = (v: number) => M.top + innerH - (v / top) * innerH;

  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.revenue).toFixed(1)}`).join('');
  const area = n ? `${line}L${x(n - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z` : '';
  const labels = tickIndexes(n, Math.max(2, Math.floor(innerW / 74)));
  const showDots = n <= 12;
  const empty = max === 0;

  const pick = (e: PointerEvent<SVGRectElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / rect.width;
    setActive(Math.min(n - 1, Math.max(0, Math.round(ratio * (n - 1)))));
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!n) return;
    const moves: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, Home: -n, End: n };
    if (!(e.key in moves)) return;
    e.preventDefault();
    setActive((a) => Math.min(n - 1, Math.max(0, (a ?? n - 1) + moves[e.key])));
  };

  const cur = active !== null ? points[active] : null;
  const total = points.reduce((s, p) => s + p.revenue, 0);
  // Keep the tooltip inside the chart near the edges.
  const tipX = active !== null ? x(active) : 0;
  const tipAlign = tipX < 110 ? 'start' : tipX > width - 110 ? 'end' : 'center';

  return (
    <div
      ref={ref}
      className="dash-chart"
      tabIndex={0}
      role="group"
      aria-label={`Paid revenue by ${unit}, ${formatPrice(total)} in total. Use the left and right arrow keys to read each ${unit}.`}
      onKeyDown={onKeyDown}
      onFocus={() => setActive((a) => a ?? n - 1)}
      onBlur={() => setActive(null)}
    >
      <svg width={width} height={HEIGHT} aria-hidden="true">
        <defs>
          <linearGradient id="dash-sales-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" className="dash-area-stop" stopOpacity="0.16" />
            <stop offset="100%" className="dash-area-stop" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {ticks.map((t) => (
          <g key={t}>
            <line className={t === 0 ? 'dash-axis' : 'dash-grid'} x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} />
            <text className="dash-tick" x={M.left - 10} y={y(t)} dy="0.32em" textAnchor="end">
              {formatTakaCompact(t)}
            </text>
          </g>
        ))}

        {labels.map((i) => (
          <text
            key={i}
            className="dash-tick"
            x={x(i)}
            y={HEIGHT - 10}
            textAnchor={n > 1 && i === 0 ? 'start' : n > 1 && i === n - 1 ? 'end' : 'middle'}
          >
            {bucketTick(points[i].start, unit)}
          </text>
        ))}

        {!empty && <path d={area} fill="url(#dash-sales-fill)" />}
        <path d={line} className="dash-line" />

        {cur && active !== null && (
          <line className="dash-crosshair" x1={x(active)} x2={x(active)} y1={M.top} y2={M.top + innerH} />
        )}

        {!empty &&
          points.map((p, i) =>
            showDots || i === active || i === n - 1 ? (
              <circle key={i} className={`dash-dot ${i === active ? 'is-active' : ''}`} cx={x(i)} cy={y(p.revenue)} r={i === active ? 5.5 : 4} />
            ) : null,
          )}

        {/* Hit area: the whole plot, so the reader aims at a date, not at a 2px line. */}
        <rect
          className="dash-hit"
          x={M.left}
          y={M.top}
          width={innerW}
          height={innerH}
          onPointerMove={pick}
          onPointerDown={pick}
          onPointerLeave={() => setActive(null)}
        />
      </svg>

      {empty && (
        <div className="dash-chart__empty">
          <TrendingUp size={22} aria-hidden="true" />
          <strong>No paid sales in this period</strong>
          <span>Revenue appears here once orders are delivered and paid.</span>
        </div>
      )}

      {cur && active !== null && (
        <div className={`dash-tip dash-tip--${tipAlign}`} style={{ left: tipX, top: y(cur.revenue) }} role="status">
          <span className="dash-tip__head">{bucketLabel(cur.start, cur.end, unit)}</span>
          <span className="dash-tip__row">
            <i className="dash-key dash-key--line" aria-hidden="true" />
            <strong>{formatPrice(cur.revenue)}</strong>
            <span>revenue</span>
          </span>
          <span className="dash-tip__sub">
            {formatCount(cur.orders)} paid order{cur.orders === 1 ? '' : 's'}
          </span>
        </div>
      )}
    </div>
  );
}

/** The same data as a table (chart card's "Table" view). */
export function SalesTable({ points, unit }: SalesChartProps) {
  return (
    <table className="dash-table">
      <thead>
        <tr>
          <th scope="col">{unit === 'month' ? 'Month' : unit === 'week' ? 'Week' : 'Day'}</th>
          <th scope="col">Paid orders</th>
          <th scope="col">Revenue</th>
        </tr>
      </thead>
      <tbody>
        {[...points].reverse().map((p) => (
          <tr key={p.start}>
            <th scope="row">{bucketLabel(p.start, p.end, unit)}</th>
            <td>{formatCount(p.orders)}</td>
            <td>{formatPrice(p.revenue)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
