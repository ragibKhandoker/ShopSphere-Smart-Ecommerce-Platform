import type { EvaluationMetrics, EvaluationStrategy, EvaluationTrendPoint } from '@shopsphere/shared';
import { useState } from 'react';
import { STRATEGIES, STRATEGY_COLORS, STRATEGY_LABELS } from './evaluationUi.tsx';

// Charts of Admin > Search evaluation: one line per strategy over runs, strategies side by side, passed vs failed.
// Colours follow the strategy (fixed slots), every chart has a legend for its series and a tooltip on hover/focus,
// and the page offers the same numbers as tables.

export function Legend({ items }: { items: { label: string; color: string }[] }) {
  return (
    <ul className="sa-legend">
      {items.map((i) => (
        <li key={i.label}>
          <span className="sa-legend__swatch" style={{ background: i.color }} aria-hidden="true" />
          {i.label}
        </li>
      ))}
    </ul>
  );
}

const W = 600;
const H = 180;

/** One metric over the last runs, a 2px line per strategy, with a crosshair and a tooltip per run. */
export function TrendChart({ points, value, format, label, maxValue }: { points: EvaluationTrendPoint[]; value: (p: EvaluationTrendPoint) => number | null; format: (n: number) => string; label: string; maxValue?: number }) {
  const [active, setActive] = useState<number | null>(null);
  const runs = [...new Map(points.map((p) => [p.runId, p])).values()];
  const strategies = STRATEGIES.filter((s) => points.some((p) => p.strategy === s && value(p) !== null));
  if (!runs.length || !strategies.length) return <p className="aia-empty">No completed runs yet.</p>;
  const at = (runId: string, s: EvaluationStrategy) => {
    const p = points.find((x) => x.runId === runId && x.strategy === s);
    return p ? value(p) : null;
  };
  const known = points.map(value).filter((v): v is number => v !== null);
  const max = maxValue ?? (Math.max(...known) || 1);
  const x = (i: number) => (runs.length === 1 ? W / 2 : (i / (runs.length - 1)) * W);
  const y = (v: number) => H - (v / max) * (H - 8);
  const path = (s: EvaluationStrategy) => {
    let d = '';
    let pen = false;
    runs.forEach((r, i) => {
      const v = at(r.runId, s);
      if (v === null) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  };
  return (
    <>
      {strategies.length > 1 && <Legend items={strategies.map((s) => ({ label: STRATEGY_LABELS[s], color: STRATEGY_COLORS[s] }))} />}
      <div className="sa-line" role="img" aria-label={label} onMouseLeave={() => setActive(null)}>
        <span className="aia-bars__max">{format(max)}</span>
        <div className="sa-line__plot">
          <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
            <line x1="0" x2={W} y1={H / 2} y2={H / 2} className="sa-line__grid" />
            {strategies.map((s) => (
              <path key={s} d={path(s)} fill="none" stroke={STRATEGY_COLORS[s]} strokeWidth="2" vectorEffect="non-scaling-stroke" strokeLinejoin="round" strokeLinecap="round" />
            ))}
            {active !== null && <line x1={x(active)} x2={x(active)} y1="0" y2={H} className="sa-line__cross" vectorEffect="non-scaling-stroke" />}
          </svg>
          {active !== null &&
            strategies.map((s) => {
              const v = at(runs[active].runId, s);
              return v === null ? null : <span key={s} className="sa-line__dot" style={{ left: `${(x(active) / W) * 100}%`, top: `${(y(v) / H) * 100}%`, background: STRATEGY_COLORS[s] }} />;
            })}
          {runs.length === 1 &&
            strategies.map((s) => {
              const v = at(runs[0].runId, s);
              return v === null ? null : <span key={s} className="sa-line__dot" style={{ left: '50%', top: `${(y(v) / H) * 100}%`, background: STRATEGY_COLORS[s] }} />;
            })}
          <div className="sa-line__hits">
            {runs.map((r, i) => (
              <button
                key={r.runId}
                type="button"
                onMouseEnter={() => setActive(i)}
                onFocus={() => setActive(i)}
                onBlur={() => setActive(null)}
                aria-label={`${r.label || 'Run'} ${new Date(r.completedAt).toLocaleDateString('en-GB')}: ${strategies.map((s) => `${STRATEGY_LABELS[s]} ${at(r.runId, s) === null ? '—' : format(at(r.runId, s)!)}`).join(', ')}`}
              />
            ))}
          </div>
          {active !== null && (
            <span className="aia-bars__tip sa-line__tip" role="tooltip" style={{ left: `${Math.min(85, Math.max(15, (x(active) / W) * 100))}%` }}>
              <strong>{runs[active].label || new Date(runs[active].completedAt).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</strong>
              {strategies.map((s) => {
                const v = at(runs[active].runId, s);
                return (
                  <span key={s}>
                    <i className="sa-tip-dot" style={{ background: STRATEGY_COLORS[s] }} aria-hidden="true" /> {STRATEGY_LABELS[s]}: {v === null ? '—' : format(v)}
                  </span>
                );
              })}
            </span>
          )}
        </div>
        <div className="aia-bars__axis">
          <span>{new Date(runs[0].completedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
          <span>{new Date(runs.at(-1)!.completedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</span>
        </div>
      </div>
    </>
  );
}

const COMPARED: { key: string; label: string; pick: (m: EvaluationMetrics) => number | null }[] = [
  { key: 'p5', label: 'Precision@5', pick: (m) => m.precision5 },
  { key: 'r5', label: 'Recall@5', pick: (m) => m.recall5 },
  { key: 'f1', label: 'F1', pick: (m) => m.f1 },
  { key: 'mrr', label: 'MRR', pick: (m) => m.mrr },
  { key: 'ndcg', label: 'NDCG@5', pick: (m) => m.ndcg5 },
];

/** Quality metrics (0-1) of each strategy, as grouped horizontal bars with values. */
export function StrategyBars({ rows }: { rows: { strategy: EvaluationStrategy; metrics: EvaluationMetrics }[] }) {
  if (!rows.length) return <p className="aia-empty">Run a comparison (several strategies in one run) to see them side by side.</p>;
  return (
    <>
      <Legend items={rows.map((r) => ({ label: STRATEGY_LABELS[r.strategy], color: STRATEGY_COLORS[r.strategy] }))} />
      <div className="ev-groups">
        {COMPARED.map((c) => (
          <div key={c.key} className="ev-group">
            <span className="ev-group__label">{c.label}</span>
            <div className="ev-group__bars">
              {rows.map((r) => {
                const v = c.pick(r.metrics);
                return (
                  <div key={r.strategy} className="ev-group__row" title={`${STRATEGY_LABELS[r.strategy]} ${c.label}: ${v === null ? '—' : v.toFixed(3)}`}>
                    <span className="ev-group__track">
                      <span className="ev-group__bar" style={{ width: `${(v ?? 0) * 100}%`, background: STRATEGY_COLORS[r.strategy] }} />
                    </span>
                    <strong>{v === null ? '—' : v.toFixed(3)}</strong>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

/** Passed vs failed cases per run (all strategies together), stacked, with a tooltip per run. */
export function PassFailBars({ points }: { points: EvaluationTrendPoint[] }) {
  const [active, setActive] = useState<number | null>(null);
  const runs = [...points.reduce((map, p) => {
    const r = map.get(p.runId) ?? { runId: p.runId, label: p.label, completedAt: p.completedAt, passed: 0, failed: 0 };
    r.passed += p.passed;
    r.failed += p.failed;
    return map.set(p.runId, r);
  }, new Map<string, { runId: string; label: string; completedAt: string; passed: number; failed: number }>()).values()];
  if (!runs.length) return <p className="aia-empty">No completed runs yet.</p>;
  const max = Math.max(1, ...runs.map((r) => r.passed + r.failed));
  return (
    <>
      <Legend items={[{ label: 'Passed', color: 'var(--ev-pass)' }, { label: 'Failed', color: 'var(--ev-fail)' }]} />
      <div className="aia-bars sa-bars" role="img" aria-label="Passed and failed cases per run" onMouseLeave={() => setActive(null)}>
        <span className="aia-bars__max">{max}</span>
        <div className="aia-bars__plot">
          {runs.map((r, i) => (
            <button key={r.runId} type="button" className={`aia-bars__slot${active === i ? ' is-active' : ''}`} onMouseEnter={() => setActive(i)} onFocus={() => setActive(i)} onBlur={() => setActive(null)} aria-label={`${r.label || 'Run'}: ${r.passed} passed, ${r.failed} failed`}>
              <span className="sa-stack" style={{ height: `${((r.passed + r.failed) / max) * 100}%` }}>
                {r.passed > 0 && <span className="sa-stack__seg" style={{ flexGrow: r.passed, background: 'var(--ev-pass)' }} />}
                {r.failed > 0 && <span className="sa-stack__seg" style={{ flexGrow: r.failed, background: 'var(--ev-fail)' }} />}
              </span>
              {active === i && (
                <span className="aia-bars__tip" role="tooltip">
                  <strong>{r.label || new Date(r.completedAt).toLocaleDateString('en-GB')}</strong>
                  <span>{r.passed} passed</span>
                  <span>{r.failed} failed</span>
                </span>
              )}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
