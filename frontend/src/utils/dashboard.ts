// Labels, number formats and axis maths shared by the admin dashboard charts.
import type { BucketUnit, DashboardRange } from '../types/dashboard.ts';

export const RANGE_OPTIONS: { value: DashboardRange; label: string; short: string }[] = [
  { value: '7d', label: 'Last 7 days', short: '7D' },
  { value: '30d', label: 'Last 30 days', short: '30D' },
  { value: '90d', label: 'Last 90 days', short: '90D' },
  { value: 'year', label: 'This year', short: 'Year' },
];

export const rangeLabel = (range: DashboardRange) => RANGE_OPTIONS.find((o) => o.value === range)?.label ?? '';

/** What a range is compared with, e.g. "previous 7 days". */
export const previousLabel = (range: DashboardRange) =>
  range === 'year' ? 'same period last year' : `previous ${rangeLabel(range).replace('Last ', '')}`;

// Bangladesh time, same as the server's buckets.
const TZ = 'Asia/Dhaka';

const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) =>
  new Date(iso).toLocaleDateString('en-GB', { timeZone: TZ, ...opts });

/** Short axis label for a bucket: "12 Dec", or "Jan" for months. */
export const bucketTick = (start: string, unit: BucketUnit) =>
  unit === 'month' ? fmt(start, { month: 'short' }) : fmt(start, { day: 'numeric', month: 'short' });

/** Full label for tooltips and tables: "Tue, 12 Dec", "12 – 18 Dec", "January 2026". */
export const bucketLabel = (start: string, end: string, unit: BucketUnit) => {
  if (unit === 'month') return fmt(start, { month: 'long', year: 'numeric' });
  if (unit === 'day') return fmt(start, { weekday: 'short', day: 'numeric', month: 'short' });
  // A week: from its first day to its last (end is exclusive).
  const last = new Date(new Date(end).getTime() - 1).toISOString();
  return `${fmt(start, { day: 'numeric', month: 'short' })} – ${fmt(last, { day: 'numeric', month: 'short' })}`;
};

export const formatCount = (n: number) => n.toLocaleString('en-IN');

/** Compact taka for axis ticks, in the units used in Bangladesh: ৳950, ৳12K, ৳1.5L (lakh), ৳2Cr (crore). */
export const formatTakaCompact = (n: number) => {
  const trim = (v: number) => String(Math.round(v * 10) / 10);
  if (n >= 1e7) return `৳${trim(n / 1e7)}Cr`;
  if (n >= 1e5) return `৳${trim(n / 1e5)}L`;
  if (n >= 1e3) return `৳${trim(n / 1e3)}K`;
  return `৳${Math.round(n)}`;
};

/** Round axis ticks from 0 up to at least `max` (about `count` steps). `integer` for counts (no 2.5 customers). */
export const niceTicks = (max: number, count = 4, integer = false) => {
  if (max <= 0) return [0, 1, 2, 3, 4].slice(0, count + 1);
  const rough = max / count;
  const mag = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= rough) ?? 10 * mag;
  const whole = integer ? Math.max(1, Math.ceil(step)) : Math.max(1, step);
  const ticks: number[] = [];
  for (let v = 0; v < max + whole; v += whole) ticks.push(Math.round(v * 100) / 100);
  return ticks;
};

/** Indexes of the x-axis labels to show so they never crowd (always the first and last). */
export const tickIndexes = (length: number, maxLabels: number) => {
  if (length <= maxLabels) return Array.from({ length }, (_, i) => i);
  const step = Math.ceil((length - 1) / (maxLabels - 1));
  const out: number[] = [];
  for (let i = 0; i < length; i += step) out.push(i);
  // Drop the label before the last one if it would sit too close to it.
  if (out.length > 1 && length - 1 - out[out.length - 1] < step * 0.8) out.pop();
  out.push(length - 1);
  return out;
};
