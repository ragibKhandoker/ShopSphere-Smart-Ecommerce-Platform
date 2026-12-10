import { UserPlus } from 'lucide-react';
import { useState } from 'react';
import useElementWidth from '../../hooks/useElementWidth.ts';
import type { BucketUnit, SignupPoint } from '../../types/dashboard.ts';
import { bucketLabel, bucketTick, formatCount, niceTicks, tickIndexes } from '../../utils/dashboard.ts';

const HEIGHT = 240;
const M = { top: 16, right: 12, bottom: 34, left: 40 };
const MAX_BAR = 24;

interface CustomerGrowthChartProps {
  points: SignupPoint[];
  unit: BucketUnit;
}

// Columns: new customer sign-ups per day/week/month. Each column is its own hover/focus
// target (the whole slot, not just the painted bar) with a tooltip.
export default function CustomerGrowthChart({ points, unit }: CustomerGrowthChartProps) {
  const [ref, width] = useElementWidth<HTMLDivElement>(480);
  const [active, setActive] = useState<number | null>(null);

  const n = points.length;
  const innerW = Math.max(width - M.left - M.right, 10);
  const innerH = HEIGHT - M.top - M.bottom;
  const max = Math.max(0, ...points.map((p) => p.count));
  const ticks = niceTicks(Math.max(max, 4), 4, true);
  const top = ticks[ticks.length - 1];
  const band = innerW / Math.max(n, 1);
  // Thin columns with air between them (2px minimum gap).
  const barW = Math.max(2, Math.min(MAX_BAR, band * 0.62, band - 2));
  const y = (v: number) => M.top + innerH - (v / top) * innerH;
  const cx = (i: number) => M.left + band * i + band / 2;
  const labels = tickIndexes(n, Math.max(2, Math.floor(innerW / 64)));
  const empty = max === 0;

  // Rounded top corners (4px), square at the baseline.
  const column = (i: number, v: number) => {
    const h = innerH - (y(v) - M.top);
    const r = Math.min(4, barW / 2, h);
    const x0 = cx(i) - barW / 2;
    const x1 = x0 + barW;
    const yb = M.top + innerH;
    const yt = yb - h;
    return `M${x0},${yb}V${yt + r}Q${x0},${yt} ${x0 + r},${yt}H${x1 - r}Q${x1},${yt} ${x1},${yt + r}V${yb}Z`;
  };

  const cur = active !== null ? points[active] : null;
  const tipX = active !== null ? cx(active) : 0;
  const tipAlign = tipX < 100 ? 'start' : tipX > width - 100 ? 'end' : 'center';

  return (
    <div ref={ref} className="dash-chart">
      <svg width={width} height={HEIGHT} role="img" aria-label={`New customers by ${unit}`}>
        {ticks.map((t) => (
          <g key={t} aria-hidden="true">
            <line className={t === 0 ? 'dash-axis' : 'dash-grid'} x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} />
            <text className="dash-tick" x={M.left - 10} y={y(t)} dy="0.32em" textAnchor="end">
              {formatCount(t)}
            </text>
          </g>
        ))}
        {labels.map((i) => (
          <text key={i} className="dash-tick" x={cx(i)} y={HEIGHT - 10} textAnchor="middle" aria-hidden="true">
            {bucketTick(points[i].start, unit)}
          </text>
        ))}

        {points.map((p, i) => (
          <g key={p.start}>
            {p.count > 0 && <path d={column(i, p.count)} className={`dash-col ${active === i ? 'is-active' : ''}`} />}
            <rect
              className="dash-hit"
              x={M.left + band * i}
              y={M.top}
              width={band}
              height={innerH}
              tabIndex={0}
              aria-label={`${bucketLabel(p.start, p.end, unit)}: ${p.count} new customer${p.count === 1 ? '' : 's'}`}
              onPointerEnter={() => setActive(i)}
              onPointerLeave={() => setActive(null)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
            />
          </g>
        ))}
      </svg>

      {empty && (
        <div className="dash-chart__empty">
          <UserPlus size={22} aria-hidden="true" />
          <strong>No new customers in this period</strong>
          <span>Sign-ups will show here as people create accounts.</span>
        </div>
      )}

      {cur && active !== null && (
        <div className={`dash-tip dash-tip--${tipAlign}`} style={{ left: tipX, top: y(cur.count) }} role="status">
          <span className="dash-tip__head">{bucketLabel(cur.start, cur.end, unit)}</span>
          <span className="dash-tip__row">
            <i className="dash-key dash-key--bar" aria-hidden="true" />
            <strong>{formatCount(cur.count)}</strong>
            <span>new customer{cur.count === 1 ? '' : 's'}</span>
          </span>
        </div>
      )}
    </div>
  );
}

export function CustomerGrowthTable({ points, unit }: CustomerGrowthChartProps) {
  return (
    <table className="dash-table">
      <thead>
        <tr>
          <th scope="col">{unit === 'month' ? 'Month' : unit === 'week' ? 'Week' : 'Day'}</th>
          <th scope="col">New customers</th>
        </tr>
      </thead>
      <tbody>
        {[...points].reverse().map((p) => (
          <tr key={p.start}>
            <th scope="row">{bucketLabel(p.start, p.end, unit)}</th>
            <td>{formatCount(p.count)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
