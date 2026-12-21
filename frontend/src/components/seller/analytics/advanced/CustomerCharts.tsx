import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import useElementWidth from '../../../../hooks/useElementWidth.ts';
import type { CustomerGrowthPoint } from '../../../../types/analytics.ts';
import type { BucketUnit } from '../../../../types/dashboard.ts';
import { bucketLabel, bucketTick, formatCount, niceTicks, tickIndexes } from '../../../../utils/dashboard.ts';

const HEIGHT = 240;
const M = { top: 16, right: 16, bottom: 32, left: 44 };

/** Pointer or arrow keys pick a bucket; the tooltip shows its numbers. */
function usePicker(n: number) {
  const [active, setActive] = useState<number | null>(null);
  const pick = (e: PointerEvent<SVGRectElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setActive(Math.min(n - 1, Math.max(0, Math.floor(((e.clientX - r.left) / r.width) * n))));
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, Home: -n, End: n };
    if (!(e.key in moves) || !n) return;
    e.preventDefault();
    setActive((a) => Math.min(n - 1, Math.max(0, (a ?? n - 1) + moves[e.key])));
  };
  return { active, setActive, pick, onKeyDown };
}

function Axes({ width, ticks, y, points, unit, x }: { width: number; ticks: number[]; y: (v: number) => number; points: CustomerGrowthPoint[]; unit: BucketUnit; x: (i: number) => number }) {
  const labels = tickIndexes(points.length, Math.max(2, Math.floor((width - M.left - M.right) / 74)));
  return (
    <>
      {ticks.map((t) => (
        <g key={t}>
          <line className={t === 0 ? 'dash-axis' : 'dash-grid'} x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} />
          <text className="dash-tick" x={M.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
            {formatCount(t)}
          </text>
        </g>
      ))}
      {labels.map((i) => (
        <text key={i} className="dash-tick" x={x(i)} y={HEIGHT - 8} textAnchor="middle">
          {bucketTick(points[i].start, unit)}
        </text>
      ))}
    </>
  );
}

/** Customers so far (the shop's whole customer base), over the period. */
export function CustomerTotalChart({ points, unit }: { points: CustomerGrowthPoint[]; unit: BucketUnit }) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const n = points.length;
  const { active, setActive, pick, onKeyDown } = usePicker(n);
  const innerW = Math.max(width - M.left - M.right, 10);
  const innerH = HEIGHT - M.top - M.bottom;
  const ticks = niceTicks(Math.max(4, ...points.map((p) => p.totalCustomers)), 4, true);
  const top = ticks.at(-1) || 1;
  const x = (i: number) => M.left + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const y = (v: number) => M.top + innerH - (v / top) * innerH;
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.totalCustomers).toFixed(1)}`).join('');
  const cur = active !== null ? points[active] : null;
  const last = points.at(-1);
  return (
    <div
      ref={ref}
      className="dash-chart"
      tabIndex={0}
      role="group"
      aria-label={`Customers so far, by ${unit}${last ? `: ${formatCount(last.totalCustomers)} at the end` : ''}. Use the arrow keys to read each ${unit}.`}
      onKeyDown={onKeyDown}
      onFocus={() => setActive((a) => a ?? n - 1)}
      onBlur={() => setActive(null)}
    >
      <svg width={width} height={HEIGHT} aria-hidden="true">
        <Axes width={width} ticks={ticks} y={y} points={points} unit={unit} x={x} />
        <path d={line} className="dash-line" />
        {active !== null && <line className="dash-crosshair" x1={x(active)} x2={x(active)} y1={M.top} y2={M.top + innerH} />}
        {active !== null && cur && <circle className="dash-dot is-active" cx={x(active)} cy={y(cur.totalCustomers)} r={5.5} />}
        <rect className="dash-hit" x={M.left} y={M.top} width={innerW} height={innerH} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setActive(null)} />
      </svg>
      {cur && active !== null && (
        <div className={`dash-tip dash-tip--${x(active) < 110 ? 'start' : x(active) > width - 110 ? 'end' : 'center'}`} style={{ left: x(active), top: y(cur.totalCustomers) }} role="status">
          <span className="dash-tip__head">{bucketLabel(cur.start, cur.end, unit)}</span>
          <span className="dash-tip__row">
            <strong>{formatCount(cur.totalCustomers)}</strong> <span>customers so far</span>
          </span>
          <span className="dash-tip__sub">+{formatCount(cur.newCustomers)} new</span>
        </div>
      )}
    </div>
  );
}

/** New and returning customers in each bucket, side by side. */
export function NewReturningChart({ points, unit }: { points: CustomerGrowthPoint[]; unit: BucketUnit }) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const n = points.length;
  const { active, setActive, pick, onKeyDown } = usePicker(n);
  const innerW = Math.max(width - M.left - M.right, 10);
  const innerH = HEIGHT - M.top - M.bottom;
  const ticks = niceTicks(Math.max(4, ...points.flatMap((p) => [p.newCustomers, p.returningCustomers])), 4, true);
  const top = ticks.at(-1) || 1;
  const band = innerW / Math.max(n, 1);
  const bar = Math.max(1, Math.min(14, (band - 4) / 2 - 1));
  const x = (i: number) => M.left + band * i + band / 2;
  const y = (v: number) => M.top + innerH - (v / top) * innerH;
  const cur = active !== null ? points[active] : null;
  return (
    <div
      ref={ref}
      className="dash-chart"
      tabIndex={0}
      role="group"
      aria-label={`New and returning customers by ${unit}. Use the arrow keys to read each ${unit}.`}
      onKeyDown={onKeyDown}
      onFocus={() => setActive((a) => a ?? n - 1)}
      onBlur={() => setActive(null)}
    >
      <svg width={width} height={HEIGHT} aria-hidden="true">
        <Axes width={width} ticks={ticks} y={y} points={points} unit={unit} x={x} />
        {active !== null && <rect className="aa-band" x={M.left + band * active} y={M.top} width={band} height={innerH} />}
        {points.map((p, i) => (
          <g key={p.start}>
            {p.newCustomers > 0 && <rect className="aa-bar aa-bar--new" x={x(i) - bar - 1} y={y(p.newCustomers)} width={bar} height={y(0) - y(p.newCustomers)} rx={Math.min(3, bar / 2)} />}
            {p.returningCustomers > 0 && <rect className="aa-bar aa-bar--returning" x={x(i) + 1} y={y(p.returningCustomers)} width={bar} height={y(0) - y(p.returningCustomers)} rx={Math.min(3, bar / 2)} />}
          </g>
        ))}
        <rect className="dash-hit" x={M.left} y={M.top} width={innerW} height={innerH} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setActive(null)} />
      </svg>
      {cur && active !== null && (
        <div className={`dash-tip dash-tip--${x(active) < 110 ? 'start' : x(active) > width - 110 ? 'end' : 'center'}`} style={{ left: x(active), top: y(Math.max(cur.newCustomers, cur.returningCustomers)) }} role="status">
          <span className="dash-tip__head">{bucketLabel(cur.start, cur.end, unit)}</span>
          <span className="dash-tip__row">
            <i className="aa-key aa-key--new" aria-hidden="true" /> <strong>{formatCount(cur.newCustomers)}</strong> <span>new</span>
          </span>
          <span className="dash-tip__row">
            <i className="aa-key aa-key--returning" aria-hidden="true" /> <strong>{formatCount(cur.returningCustomers)}</strong> <span>returning</span>
          </span>
        </div>
      )}
    </div>
  );
}

export function CustomerTable({ points, unit }: { points: CustomerGrowthPoint[]; unit: BucketUnit }) {
  return (
    <table className="dash-table">
      <thead>
        <tr>
          <th scope="col">{unit === 'month' ? 'Month' : unit === 'week' ? 'Week' : 'Day'}</th>
          <th scope="col">New</th>
          <th scope="col">Returning</th>
          <th scope="col">Customers so far</th>
        </tr>
      </thead>
      <tbody>
        {[...points].reverse().map((p) => (
          <tr key={p.start}>
            <th scope="row">{bucketLabel(p.start, p.end, unit)}</th>
            <td>{formatCount(p.newCustomers)}</td>
            <td>{formatCount(p.returningCustomers)}</td>
            <td>{formatCount(p.totalCustomers)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
