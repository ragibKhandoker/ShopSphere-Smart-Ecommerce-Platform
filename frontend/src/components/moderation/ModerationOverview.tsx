import type { ModerationAnalyticsResponse } from '@shopsphere/shared';
import { AlertCircle, Ban, CheckCircle2, Flag, Gauge, Hourglass, MessageSquareWarning, PackageSearch, ShieldAlert, Undo2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { moderationApi } from '../../api/moderationApi.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import ChartCard from '../admin/ChartCard.tsx';
import StatisticsCard from '../admin/StatisticsCard.tsx';
import { CATEGORY_LABELS, pct } from './moderationUi.tsx';

// Admin > Listing moderation > Overview: what the system decided and what moderators did. Every figure comes from the
// stored reports and audit trail (services/listingModeration/reviews.ts moderationAnalytics).

const OUTCOMES = [
  { key: 'approved', label: 'Approved', color: 'var(--mod-approved)' },
  { key: 'flagged', label: 'Flagged', color: 'var(--mod-flagged)' },
  { key: 'pending_review', label: 'Pending review', color: 'var(--mod-review)' },
  { key: 'rejected', label: 'Rejected', color: 'var(--mod-rejected)' },
] as const;

const DECISIONS = [
  { key: 'approve', label: 'Approved' },
  { key: 'reject', label: 'Rejected' },
  { key: 'request_changes', label: 'Changes requested' },
  { key: 'escalate', label: 'Escalated' },
] as const;

function Legend({ items }: { items: readonly { label: string; color: string }[] }) {
  return (
    <ul className="sa-legend">
      {items.map((i) => (
        <li key={i.label}>
          <span className="sa-legend__swatch" style={{ background: i.color }} aria-hidden="true" /> {i.label}
        </li>
      ))}
    </ul>
  );
}

function DailyBars({ data }: { data: ModerationAnalyticsResponse['daily'] }) {
  const [active, setActive] = useState<number | null>(null);
  const totals = data.map((d) => d.approved + d.flagged + d.pending_review + d.rejected);
  const max = Math.max(1, ...totals);
  if (!totals.some(Boolean)) return <p className="aia-empty">No listings were checked in this period.</p>;
  return (
    <>
      <Legend items={OUTCOMES} />
      <div className="aia-bars sa-bars" role="img" aria-label="Listings checked per day, by outcome" onMouseLeave={() => setActive(null)}>
        <span className="aia-bars__max">{max}</span>
        <div className="aia-bars__plot">
          {data.map((d, i) => (
            <button
              key={d.date}
              type="button"
              className={`aia-bars__slot${active === i ? ' is-active' : ''}`}
              onMouseEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
              aria-label={`${d.date}: ${totals[i]} checked`}
            >
              <span className="sa-stack" style={{ height: `${(totals[i] / max) * 100}%` }}>
                {OUTCOMES.map((o) => (d[o.key] > 0 ? <span key={o.key} className="sa-stack__seg" style={{ flexGrow: d[o.key], background: o.color }} /> : null))}
              </span>
              {active === i && (
                <span className="aia-bars__tip" role="tooltip">
                  <strong>{new Date(`${d.date}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</strong>
                  {OUTCOMES.map((o) => (
                    <span key={o.key}>
                      {o.label}: {d[o.key]}
                    </span>
                  ))}
                </span>
              )}
            </button>
          ))}
        </div>
        <div className="aia-bars__axis">
          <span>{data[0]?.date.slice(5)}</span>
          <span>{data[data.length - 1]?.date.slice(5)}</span>
        </div>
      </div>
    </>
  );
}

/** Horizontal bars of one series, labelled directly with their values. */
function HBars({ rows, label }: { rows: { label: string; value: number }[]; label: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.some((r) => r.value)) return <p className="aia-empty">Nothing in this period.</p>;
  return (
    <ul className="mod-hbars" aria-label={label}>
      {rows.map((r) => (
        <li key={r.label}>
          <span className="mod-hbars__label">{r.label}</span>
          <span className="mod-hbars__track">
            <span className="mod-hbars__bar" style={{ width: `${(r.value / max) * 100}%` }} />
          </span>
          <span className="mod-hbars__value">{r.value}</span>
        </li>
      ))}
    </ul>
  );
}

const SimpleTable = ({ head, rows }: { head: string[]; rows: (string | number)[][] }) => (
  <table className="dash-table">
    <thead>
      <tr>
        {head.map((h) => (
          <th key={h} scope="col">
            {h}
          </th>
        ))}
      </tr>
    </thead>
    <tbody>
      {rows.map((r, i) => (
        <tr key={i}>
          {r.map((c, j) => (j === 0 ? <th key={j} scope="row">{c}</th> : <td key={j}>{c}</td>))}
        </tr>
      ))}
    </tbody>
  </table>
);

export default function ModerationOverview() {
  const [days, setDays] = useState(30);
  const [data, setData] = useState<ModerationAnalyticsResponse | null>(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    moderationApi
      .analytics(days, controller.signal)
      .then(setData)
      .catch((err) => {
        if (!controller.signal.aborted) setError(readApiError(err).message);
      });
    return () => controller.abort();
  }, [days, version]);

  const loading = !data && !error;
  const t = data?.totals;

  if (error) {
    return (
      <div className="hlp-admin-error" role="alert">
        <AlertCircle size={18} aria-hidden="true" />
        <span>{error}</span>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => setVersion((v) => v + 1)}>
          Try again
        </button>
      </div>
    );
  }

  return (
    <div className="mod-overview">
      <div className="sa-stats">
        <StatisticsCard title="Listings analysed" value={t ? t.analyzed : '—'} icon={PackageSearch} loading={loading} hint={t?.checking ? `${t.checking} being checked now` : 'All moderated listings'} />
        <StatisticsCard title="Approved" value={t ? t.approved : '—'} icon={CheckCircle2} tone="success" loading={loading} />
        <StatisticsCard title="Flagged" value={t ? t.flagged : '—'} icon={Flag} tone="warning" loading={loading} />
        <StatisticsCard title="Pending review" value={t ? t.pendingReview : '—'} icon={Hourglass} tone="info" loading={loading} hint={t ? `${t.changesRequested} waiting for seller changes` : undefined} />
        <StatisticsCard title="Rejected" value={t ? t.rejected : '—'} icon={Ban} tone="danger" loading={loading} />
        <StatisticsCard title="Spam detections" value={t ? t.spam : '—'} icon={MessageSquareWarning} tone="accent" loading={loading} hint="Listings with spam findings" />
        <StatisticsCard title="Abuse detections" value={t ? t.abuse : '—'} icon={ShieldAlert} tone="danger" loading={loading} />
        <StatisticsCard title="Banned items" value={t ? t.banned : '—'} icon={Ban} tone="danger" loading={loading} hint={t ? `${t.restricted} restricted` : undefined} />
        <StatisticsCard title="False positives" value={t ? t.falsePositives : '—'} icon={Undo2} tone="primary" loading={loading} hint="Held listings an admin approved" />
        <StatisticsCard title="Avg. check time" value={data?.avgProcessingMs != null ? `${data.avgProcessingMs} ms` : '—'} icon={Gauge} tone="info" loading={loading} hint={`Last ${days} days`} />
      </div>

      <div className="mod-period">
        <label>
          <span>Period</span>
          <select value={days} onChange={(e) => setDays(Number(e.target.value))}>
            <option value={7}>Last 7 days</option>
            <option value={30}>Last 30 days</option>
            <option value={90}>Last 90 days</option>
          </select>
        </label>
        {data && (
          <span className="mod-muted">
            {data.automated} automatic decisions · {data.human} moderator decisions
          </span>
        )}
      </div>

      <div className="sa-grid">
        <ChartCard
          title="Daily moderation volume"
          subtitle="Automatic decisions per day"
          busy={loading}
          className="mod-span"
          table={data && <SimpleTable head={['Day', ...OUTCOMES.map((o) => o.label)]} rows={data.daily.map((d) => [d.date, d.approved, d.flagged, d.pending_review, d.rejected])} />}
        >
          <DailyBars data={data?.daily ?? []} />
        </ChartCard>

        <ChartCard title="Decision rates" subtitle="Share of automatic decisions" busy={loading}>
          {data && (
            <dl className="mod-rates">
              <div>
                <dt>Approval rate</dt>
                <dd>{pct(data.rates.approval)}</dd>
              </div>
              <div>
                <dt>Flag rate</dt>
                <dd>{pct(data.rates.flag)}</dd>
              </div>
              <div>
                <dt>Rejection rate</dt>
                <dd>{pct(data.rates.rejection)}</dd>
              </div>
              <div>
                <dt>Manual review rate</dt>
                <dd>{pct(data.rates.manualReview)}</dd>
              </div>
              <div>
                <dt>Spam detection rate</dt>
                <dd>{pct(data.rates.spam)}</dd>
              </div>
              <div>
                <dt>Abuse detection rate</dt>
                <dd>{pct(data.rates.abuse)}</dd>
              </div>
              <div>
                <dt>Banned item rate</dt>
                <dd>{pct(data.rates.banned)}</dd>
              </div>
              <div>
                <dt>False positive rate</dt>
                <dd title="Held listings approved by a moderator, of all moderator decisions on held listings">{pct(data.rates.falsePositive)}</dd>
              </div>
            </dl>
          )}
        </ChartCard>

        <ChartCard
          title="Moderator decisions"
          subtitle={`Human decisions, last ${days} days`}
          busy={loading}
          table={data && <SimpleTable head={['Decision', 'Count']} rows={DECISIONS.map((d) => [d.label, data.moderatorDecisions[d.key]])} />}
        >
          <HBars label="Moderator decisions" rows={DECISIONS.map((d) => ({ label: d.label, value: data?.moderatorDecisions[d.key] ?? 0 }))} />
        </ChartCard>

        <ChartCard
          title="What was detected"
          subtitle="Automatic decisions with each finding"
          busy={loading}
          table={data && <SimpleTable head={['Category', 'Decisions']} rows={data.categories.map((c) => [CATEGORY_LABELS[c.category], c.count])} />}
        >
          <HBars label="Detections by category" rows={(data?.categories ?? []).map((c) => ({ label: CATEGORY_LABELS[c.category], value: c.count }))} />
        </ChartCard>

        <ChartCard
          title="Rules that matched most"
          subtitle="Top 10 in the period"
          busy={loading}
          table={data && <SimpleTable head={['Rule', 'Matches']} rows={data.topRules.map((r) => [`${r.ruleId} · ${r.name}`, r.hits])} />}
        >
          <HBars label="Top rules" rows={(data?.topRules ?? []).map((r) => ({ label: r.name, value: r.hits }))} />
        </ChartCard>
      </div>
    </div>
  );
}
