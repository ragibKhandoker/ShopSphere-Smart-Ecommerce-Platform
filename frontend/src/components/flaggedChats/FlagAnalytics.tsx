import type { ChatFlagAnalyticsResponse } from '@shopsphere/shared';
import { useMemo, useState } from 'react';
import { CATEGORY_LABELS, duration, SEVERITY_LABELS } from '../../utils/flaggedChats.ts';
import ChartCard, { Figure } from '../admin/ChartCard.tsx';

const dayLabel = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const pct = (part: number | null) => (part === null ? '—' : `${Math.round(part * 100)}%`);

type Bucket = { key: string; label: string; count: number };

function Trend({ buckets }: { buckets: Bucket[] }) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...buckets.map((b) => b.count));
  return (
    <div className="aia-bars" role="group" aria-label="Flagged conversations over time" onMouseLeave={() => setActive(null)}>
      <span className="aia-bars__max">{max}</span>
      <div className="aia-bars__plot">
        {buckets.map((b, i) => (
          <button
            key={b.key}
            type="button"
            className={`aia-bars__slot${active === i ? ' is-active' : ''}`}
            onMouseEnter={() => setActive(i)}
            onFocus={() => setActive(i)}
            onBlur={() => setActive(null)}
            aria-label={`${b.label}: ${b.count} flagged`}
          >
            <span className="aia-bars__bar" style={{ height: b.count ? `${Math.max(3, (b.count / max) * 100)}%` : 0 }} />
            {active === i && (
              <span className={`aia-bars__tip ${i < buckets.length * 0.15 ? 'fc-tip--start' : i > buckets.length * 0.85 ? 'fc-tip--end' : ''}`} role="tooltip">
                <strong>{b.label}</strong>
                <span>{b.count} flagged</span>
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="aia-bars__axis">
        <span>{buckets[0]?.label}</span>
        <span>{buckets.at(-1)?.label}</span>
      </div>
    </div>
  );
}

const countTable = (first: string, rows: { key: string; label: string; count: number }[]) => (
  <table className="aia-table">
    <thead>
      <tr>
        <th scope="col">{first}</th>
        <th scope="col">Flagged</th>
      </tr>
    </thead>
    <tbody>
      {rows.map((r) => (
        <tr key={r.key}>
          <th scope="row">{r.label}</th>
          <td>{r.count}</td>
        </tr>
      ))}
    </tbody>
  </table>
);

function Bars({ rows, tone }: { rows: Bucket[]; tone?: (key: string) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <ul className="pa-bars fc-hbars">
      {rows.map((r) => (
        <li key={r.key} title={`${r.label}: ${r.count}`}>
          <span>{r.label}</span>
          <span className="pa-bars__track">
            <span className={tone?.(r.key)} style={{ width: `${(r.count / max) * 100}%` }} />
          </span>
          <strong>{r.count}</strong>
        </li>
      ))}
    </ul>
  );
}

/** The charts of one period: only counts, nothing of a conversation or a customer. */
export default function FlagAnalytics({ data, busy }: { data: ChatFlagAnalyticsResponse; busy: boolean }) {
  const [weekly, setWeekly] = useState(false);
  const buckets = useMemo<Bucket[]>(() => {
    if (!weekly) return data.daily.map((d) => ({ key: d.day, label: dayLabel(d.day), count: d.count }));
    // Whole weeks counted back from today, so the last one is complete.
    const weeks: Bucket[] = [];
    for (let end = data.daily.length; end > 0; end -= 7) {
      const days = data.daily.slice(Math.max(0, end - 7), end);
      weeks.unshift({ key: days[0].day, label: `${dayLabel(days[0].day)} – ${dayLabel(days.at(-1)!.day)}`, count: days.reduce((n, d) => n + d.count, 0) });
    }
    return weeks;
  }, [data.daily, weekly]);
  const total = data.daily.reduce((n, d) => n + d.count, 0);
  const categories = data.byCategory.map((c) => ({ key: c.category, label: CATEGORY_LABELS[c.category], count: c.count })).sort((a, b) => b.count - a.count);
  const severities = [...data.bySeverity].reverse().map((s) => ({ key: s.severity, label: SEVERITY_LABELS[s.severity], count: s.count }));

  return (
    <div className="aia">
      <ChartCard
        title="Flagged conversations"
        subtitle={`${total} in the last ${data.days} days`}
        busy={busy}
        figures={
          <>
            <Figure label="Closed" value={pct(data.resolutionRate)} note="resolved or dismissed" />
            <Figure label="False positives" value={pct(data.falsePositiveRate)} note="dismissed, of those closed" />
            <Figure label="Average review time" value={data.averageReviewHours === null ? '—' : duration(data.averageReviewHours)} note="from flagged to closed" />
          </>
        }
        table={countTable(weekly ? 'Week' : 'Day', buckets)}
        footer={
          <div className="hlp-tabs hlp-tabs--small" role="group" aria-label="Group by">
            <button type="button" className={weekly ? '' : 'is-active'} aria-pressed={!weekly} onClick={() => setWeekly(false)}>
              Daily
            </button>
            <button type="button" className={weekly ? 'is-active' : ''} aria-pressed={weekly} onClick={() => setWeekly(true)}>
              Weekly
            </button>
          </div>
        }
      >
        {total ? <Trend buckets={buckets} /> : <p className="aia-empty">Nothing was flagged in this period.</p>}
      </ChartCard>
      <div className="aia-split">
        <ChartCard title="By category" busy={busy} table={countTable('Category', categories)}>
          <Bars rows={categories} />
        </ChartCard>
        <ChartCard title="By severity" busy={busy} table={countTable('Severity', severities)}>
          <Bars rows={severities} tone={(k) => `fc-fill is-${k}`} />
        </ChartCard>
      </div>
    </div>
  );
}
