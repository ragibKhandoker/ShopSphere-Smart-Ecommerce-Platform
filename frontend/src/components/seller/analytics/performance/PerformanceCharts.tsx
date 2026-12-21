import { ArrowDownRight, ArrowUpRight, Minus } from 'lucide-react';
import { useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import useElementWidth from '../../../../hooks/useElementWidth.ts';
import type { BucketUnit } from '../../../../types/dashboard.ts';
import { bucketLabel, bucketTick, niceTicks, tickIndexes } from '../../../../utils/dashboard.ts';

// Charts of the Performance Analytics page (/seller/analytics/performance), drawn in SVG like the other analytics
// pages: thin lines and bars on a recessive grid, a crosshair or band with a tooltip, arrow keys to read each bucket,
// and a table view in the card around them. Series colours come from the page's categorical palette.

const HEIGHT = 240;
const M = { top: 16, right: 16, bottom: 32, left: 52 };

export interface Bucket {
  start: string;
  end: string;
}

export interface Series {
  key: string;
  label: string;
  colour: string;
  values: number[];
}

/** Pointer or arrow keys pick a bucket. */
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

function Axes({ width, ticks, y, points, unit, x, format }: { width: number; ticks: number[]; y: (v: number) => number; points: Bucket[]; unit: BucketUnit; x: (i: number) => number; format: (n: number) => string }) {
  const labels = tickIndexes(points.length, Math.max(2, Math.floor((width - M.left - M.right) / 74)));
  return (
    <>
      {ticks.map((t) => (
        <g key={t}>
          <line className={t === 0 ? 'dash-axis' : 'dash-grid'} x1={M.left} x2={width - M.right} y1={y(t)} y2={y(t)} />
          <text className="dash-tick" x={M.left - 8} y={y(t)} dy="0.32em" textAnchor="end">
            {format(t)}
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

const tipSide = (x: number, width: number) => (x < 110 ? 'start' : x > width - 110 ? 'end' : 'center');

interface TrendLinesProps {
  points: Bucket[];
  series: Series[];
  unit: BucketUnit;
  /** Axis ticks. */
  tick: (n: number) => string;
  /** Tooltip values. */
  format: (n: number, s: Series, i: number) => ReactNode;
  label: string;
  /** Whole numbers only on the axis. */
  integer?: boolean;
  /** A fixed top, e.g. 100 for a percentage that is always small. */
  min?: number;
}

/** One line per series over the period, with a crosshair and a tooltip of every series in the bucket. */
export function TrendLines({ points, series, unit, tick, format, label, integer, min = 4 }: TrendLinesProps) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const n = points.length;
  const { active, setActive, pick, onKeyDown } = usePicker(n);
  const innerW = Math.max(width - M.left - M.right, 10);
  const innerH = HEIGHT - M.top - M.bottom;
  const ticks = niceTicks(Math.max(min, ...series.flatMap((s) => s.values)), 4, integer);
  const top = ticks.at(-1) || 1;
  const x = (i: number) => M.left + (n <= 1 ? innerW / 2 : (i / (n - 1)) * innerW);
  const y = (v: number) => M.top + innerH - (v / top) * innerH;
  const cur = active !== null ? points[active] : null;
  const high = active !== null ? Math.max(...series.map((s) => s.values[active] ?? 0)) : 0;
  return (
    <div
      ref={ref}
      className="dash-chart"
      tabIndex={0}
      role="group"
      aria-label={`${label}, by ${unit}. Use the arrow keys to read each ${unit}.`}
      onKeyDown={onKeyDown}
      onFocus={() => setActive((a) => a ?? n - 1)}
      onBlur={() => setActive(null)}
    >
      <svg width={width} height={HEIGHT} aria-hidden="true">
        <Axes width={width} ticks={ticks} y={y} points={points} unit={unit} x={x} format={tick} />
        {series.map((s) => (
          <path key={s.key} d={s.values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')} className="pa-line" style={{ stroke: s.colour }} />
        ))}
        {n === 1 && series.map((s) => <circle key={s.key} cx={x(0)} cy={y(s.values[0] ?? 0)} r={4} style={{ fill: s.colour }} />)}
        {active !== null && <line className="dash-crosshair" x1={x(active)} x2={x(active)} y1={M.top} y2={M.top + innerH} />}
        {active !== null &&
          series.map((s) => <circle key={s.key} className="pa-dot" cx={x(active)} cy={y(s.values[active] ?? 0)} r={5} style={{ fill: s.colour }} />)}
        <rect className="dash-hit" x={M.left} y={M.top} width={innerW} height={innerH} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setActive(null)} />
      </svg>
      {cur && active !== null && (
        <div className={`dash-tip dash-tip--${tipSide(x(active), width)}`} style={{ left: x(active), top: y(high) }} role="status">
          <span className="dash-tip__head">{bucketLabel(cur.start, cur.end, unit)}</span>
          {series.map((s) => (
            <span key={s.key} className="dash-tip__row">
              {series.length > 1 && <i className="aa-key" style={{ background: s.colour }} aria-hidden="true" />} <strong>{format(s.values[active] ?? 0, s, active)}</strong>{' '}
              <span>{s.label}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

/** Two measures per bucket side by side (e.g. promotion vs other sales). */
export function PairBars({ points, series, unit, tick, format, label }: Omit<TrendLinesProps, 'integer' | 'min'>) {
  const [ref, width] = useElementWidth<HTMLDivElement>();
  const n = points.length;
  const { active, setActive, pick, onKeyDown } = usePicker(n);
  const innerW = Math.max(width - M.left - M.right, 10);
  const innerH = HEIGHT - M.top - M.bottom;
  const ticks = niceTicks(Math.max(4, ...series.flatMap((s) => s.values)), 4);
  const top = ticks.at(-1) || 1;
  const band = innerW / Math.max(n, 1);
  const bar = Math.max(1, Math.min(14, (band - 4) / series.length - 2));
  const x = (i: number) => M.left + band * i + band / 2;
  const y = (v: number) => M.top + innerH - (v / top) * innerH;
  const cur = active !== null ? points[active] : null;
  const high = active !== null ? Math.max(...series.map((s) => s.values[active] ?? 0)) : 0;
  const offset = (k: number) => (k - series.length / 2) * (bar + 2) + 1;
  return (
    <div
      ref={ref}
      className="dash-chart"
      tabIndex={0}
      role="group"
      aria-label={`${label}, by ${unit}. Use the arrow keys to read each ${unit}.`}
      onKeyDown={onKeyDown}
      onFocus={() => setActive((a) => a ?? n - 1)}
      onBlur={() => setActive(null)}
    >
      <svg width={width} height={HEIGHT} aria-hidden="true">
        <Axes width={width} ticks={ticks} y={y} points={points} unit={unit} x={x} format={tick} />
        {active !== null && <rect className="aa-band" x={M.left + band * active} y={M.top} width={band} height={innerH} />}
        {points.map((p, i) => (
          <g key={p.start}>
            {series.map((s, k) =>
              (s.values[i] ?? 0) > 0 ? (
                <rect key={s.key} x={x(i) + offset(k)} y={y(s.values[i])} width={bar} height={y(0) - y(s.values[i])} rx={Math.min(3, bar / 2)} style={{ fill: s.colour }} />
              ) : null,
            )}
          </g>
        ))}
        <rect className="dash-hit" x={M.left} y={M.top} width={innerW} height={innerH} onPointerMove={pick} onPointerDown={pick} onPointerLeave={() => setActive(null)} />
      </svg>
      {cur && active !== null && (
        <div className={`dash-tip dash-tip--${tipSide(x(active), width)}`} style={{ left: x(active), top: y(high) }} role="status">
          <span className="dash-tip__head">{bucketLabel(cur.start, cur.end, unit)}</span>
          {series.map((s) => (
            <span key={s.key} className="dash-tip__row">
              <i className="aa-key" style={{ background: s.colour }} aria-hidden="true" /> <strong>{format(s.values[active] ?? 0, s, active)}</strong> <span>{s.label}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export interface RankRow {
  key: string;
  label: string;
  value: number;
  /** Under or beside the value, e.g. "3 orders". */
  note?: string;
}

/** Ranked bars of one measure, one hue; the value is written at the end of each bar. */
export function RankBars({ rows, format, label, empty, limit = 8 }: { rows: RankRow[]; format: (n: number) => string; label: string; empty: string; limit?: number }) {
  const list = rows.filter((r) => r.value > 0).slice(0, limit);
  const max = Math.max(...list.map((r) => r.value), 1);
  if (!list.length) return <p className="sa-muted">{empty}</p>;
  return (
    <ul className="aa-bars" aria-label={label}>
      {list.map((r) => (
        <li key={r.key} className="aa-bars__row" title={`${r.label}: ${format(r.value)}${r.note ? ` · ${r.note}` : ''}`}>
          <span className="aa-bars__label">{r.label}</span>
          <span className="aa-bars__track" aria-hidden="true">
            <span className="aa-bars__bar" style={{ width: `${(r.value / max) * 100}%` }} />
          </span>
          <span className="aa-bars__value">
            {format(r.value)}
            {r.note && <small className="aa-sub"> {r.note}</small>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * A change against the period before: an arrow, words and colour. `good` says which way is better; points are for
 * rates (percentage points), percent for amounts.
 */
export function Delta({ value, unit, good, label }: { value: number | null; unit: 'pt' | '%'; good: 'up' | 'down'; label?: string }) {
  if (value === null)
    return (
      <p className="dash-change dash-change--flat">
        <Minus size={14} aria-hidden="true" />
        <span>Nothing to compare with</span>
      </p>
    );
  const dir = value > 0 ? 'up' : value < 0 ? 'down' : 'flat';
  const Icon = dir === 'up' ? ArrowUpRight : dir === 'down' ? ArrowDownRight : Minus;
  const tone = dir === 'flat' ? 'flat' : dir === good ? 'up' : 'down';
  const size = Math.abs(value).toLocaleString('en-IN', { maximumFractionDigits: 1 });
  return (
    <p className={`dash-change dash-change--${tone}`}>
      <span className="dash-change__pill">
        <Icon size={14} aria-hidden="true" />
        <span className="sr-only">{dir === 'up' ? 'Up' : dir === 'down' ? 'Down' : 'No change'}</span>
        {dir === 'flat' ? (unit === 'pt' ? '0 pts' : '0%') : unit === 'pt' ? `${size} pts` : `${size}%`}
      </span>
      {label && <span className="dash-change__label">{label}</span>}
    </p>
  );
}

/** A headline number: what it is, the value, how it moved and a line under it. */
export function Kpi({ title, value, delta, hint, tone = 'primary', icon: Icon }: { title: string; value: ReactNode; delta?: ReactNode; hint?: ReactNode; tone?: string; icon: typeof Minus }) {
  return (
    <article className="dash-stat">
      <div className="dash-stat__top">
        <h3 className="dash-stat__title">{title}</h3>
        <span className={`dash-stat__icon dash-stat__icon--${tone}`} aria-hidden="true">
          <Icon size={20} />
        </span>
      </div>
      <p className="dash-stat__value">{value}</p>
      {delta}
      {hint && <p className="dash-stat__hint">{hint}</p>}
    </article>
  );
}

export function KpiSkeletons({ count }: { count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="dash-stat" aria-hidden="true">
          <div className="dash-stat__top">
            <span className="skeleton" style={{ width: 96, height: 14, borderRadius: 6 }} />
            <span className="skeleton" style={{ width: 40, height: 40, borderRadius: 12 }} />
          </div>
          <span className="skeleton" style={{ width: '60%', height: 30, borderRadius: 8 }} />
          <span className="skeleton" style={{ width: '85%', height: 12, borderRadius: 6 }} />
        </div>
      ))}
    </>
  );
}
