import type { EvaluationFailureReason, EvaluationRunStatus, EvaluationStrategy, MetricChange, RegressionMetric } from '@shopsphere/shared';
import { CheckCircle2, CircleSlash, Clock, Loader2, XCircle } from 'lucide-react';

// Small shared pieces of Admin > Search evaluation (docs/ASSISTANT_EVALUATION.md).

export const STRATEGY_LABELS: Record<EvaluationStrategy, string> = { semantic: 'Semantic', keyword: 'Keyword', hybrid: 'Hybrid' };
export const STRATEGIES: EvaluationStrategy[] = ['hybrid', 'semantic', 'keyword'];
/** Validated categorical slots (styles/evaluation.css), fixed per strategy: colour follows the strategy, never its rank. */
export const STRATEGY_COLORS: Record<EvaluationStrategy, string> = { hybrid: 'var(--ev-series-1)', semantic: 'var(--ev-series-2)', keyword: 'var(--ev-series-3)' };

export const FAILURE_LABELS: Record<EvaluationFailureReason, string> = {
  error: 'Search error',
  no_results: 'No results',
  no_relevant_in_top_k: 'No expected product in top K',
  below_threshold: 'NDCG below the case’s threshold',
  intent_mismatch: 'Results don’t fit the intent',
};

export const METRIC_LABELS: Record<RegressionMetric, string> = {
  precision5: 'Precision@5',
  recall5: 'Recall@5',
  f1: 'F1',
  mrr: 'MRR',
  ndcg5: 'NDCG@5',
  hitRate: 'Hit rate',
  avgLatency: 'Avg. latency',
  p95Latency: 'P95 latency',
  errorRate: 'Error rate',
  fallbackRate: 'Fallback rate',
};

/** 0-1 as a percentage with one decimal; "—" for null. */
export const pct = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${(n * 100).toFixed(1)}%`);
/** 0-1 as a score with three decimals. */
export const score = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toFixed(3));
export const ms = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n >= 1000 ? `${(n / 1000).toFixed(2)} s` : `${Math.round(n)} ms`);
export const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

/** A metric's value as shown: latency in ms, rates as %, scores with 3 decimals. */
export const metricText = (metric: RegressionMetric, n: number | null) =>
  metric === 'avgLatency' || metric === 'p95Latency' ? ms(n) : metric === 'errorRate' || metric === 'fallbackRate' || metric === 'hitRate' ? pct(n) : score(n);

export const changeText = (c: MetricChange) => {
  if (c.relative !== null) return `${c.relative > 0 ? '+' : ''}${(c.relative * 100).toFixed(2)}%`;
  if (c.absolute !== null) return `${c.absolute > 0 ? '+' : ''}${metricText(c.metric, c.absolute)}`;
  return '—';
};

const STATUS: Record<EvaluationRunStatus, { label: string; icon: typeof Clock }> = {
  queued: { label: 'Queued', icon: Clock },
  running: { label: 'Running', icon: Loader2 },
  completed: { label: 'Completed', icon: CheckCircle2 },
  failed: { label: 'Failed', icon: XCircle },
  cancelled: { label: 'Cancelled', icon: CircleSlash },
};

export function RunStatusBadge({ status }: { status: EvaluationRunStatus }) {
  const { label, icon: Icon } = STATUS[status];
  return (
    <span className={`ev-status is-${status}`}>
      <Icon size={13} aria-hidden="true" className={status === 'running' ? 'spin' : undefined} /> {label}
    </span>
  );
}

export function PassBadge({ passed }: { passed: boolean }) {
  return passed ? (
    <span className="ev-pass is-pass">
      <CheckCircle2 size={13} aria-hidden="true" /> Pass
    </span>
  ) : (
    <span className="ev-pass is-fail">
      <XCircle size={13} aria-hidden="true" /> Fail
    </span>
  );
}

export function StrategyChip({ strategy }: { strategy: EvaluationStrategy }) {
  return (
    <span className="ev-chip">
      <i style={{ background: STRATEGY_COLORS[strategy] }} aria-hidden="true" /> {STRATEGY_LABELS[strategy]}
    </span>
  );
}

export function Progress({ done, total }: { done: number; total: number }) {
  const value = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="ev-progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={value} aria-label={`${done} of ${total} searches done`}>
      <span className="ev-progress__track">
        <span style={{ width: `${value}%` }} />
      </span>
      <small>
        {done} / {total} searches · {value}%
      </small>
    </div>
  );
}
