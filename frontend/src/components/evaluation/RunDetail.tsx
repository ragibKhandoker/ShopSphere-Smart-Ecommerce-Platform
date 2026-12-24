import type {
  EvaluationCompareResponse,
  EvaluationMetrics,
  EvaluationResult,
  EvaluationResultsResponse,
  EvaluationRun,
  EvaluationRunsResponse,
  EvaluationStrategy,
} from '@shopsphere/shared';
import { AlertCircle, ArrowLeft, Bookmark, ChevronDown, ChevronRight, CircleSlash, TriangleAlert } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { ApiError } from '../../api/client.ts';
import { evaluationApi } from '../../api/assistantEvaluationApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';
import Pager from '../common/Pager.tsx';
import { StrategyBars } from './EvaluationCharts.tsx';
import { changeText, FAILURE_LABELS, METRIC_LABELS, metricText, ms, PassBadge, pct, Progress, RunStatusBadge, score, STRATEGY_LABELS, StrategyChip, when } from './evaluationUi.tsx';

// One run (docs/ASSISTANT_EVALUATION.md): its progress while it goes on (polled), then the figures per strategy, the
// best strategy per metric, performance violations, the comparison with the baseline or another run, saving it as
// baseline, and every case's result with expected vs returned products.

const ROWS: { label: string; pick: (m: EvaluationMetrics) => string; best?: keyof EvaluationCompareResponse['best'] }[] = [
  { label: 'Passed / failed', pick: (m) => `${m.passed} / ${m.failed}` },
  { label: 'Precision@3', pick: (m) => score(m.precision3) },
  { label: 'Precision@5', pick: (m) => score(m.precision5), best: 'precision5' },
  { label: 'Precision@10', pick: (m) => score(m.precision10) },
  { label: 'Recall@3', pick: (m) => score(m.recall3) },
  { label: 'Recall@5', pick: (m) => score(m.recall5), best: 'recall5' },
  { label: 'Recall@10', pick: (m) => score(m.recall10) },
  { label: 'F1@K', pick: (m) => score(m.f1), best: 'f1' },
  { label: 'MRR', pick: (m) => score(m.mrr), best: 'mrr' },
  { label: 'NDCG@5', pick: (m) => score(m.ndcg5), best: 'ndcg5' },
  { label: 'NDCG@10', pick: (m) => score(m.ndcg10) },
  { label: 'Hit rate@K', pick: (m) => pct(m.hitRate) },
  { label: 'Intent score', pick: (m) => pct(m.intentScore) },
  { label: 'Avg. latency', pick: (m) => ms(m.latency.avg), best: 'avgLatency' },
  { label: 'Median latency', pick: (m) => ms(m.latency.median) },
  { label: 'P95 latency', pick: (m) => ms(m.latency.p95) },
  { label: 'P99 latency', pick: (m) => ms(m.latency.p99) },
  { label: 'Error rate', pick: (m) => pct(m.errorRate), best: 'errorRate' },
  { label: 'Fallback rate', pick: (m) => pct(m.fallbackRate) },
  { label: 'Embedding failures', pick: (m) => pct(m.embeddingFailureRate) },
  { label: 'Vector search failures', pick: (m) => pct(m.vectorFailureRate) },
  { label: 'Zero-result rate', pick: (m) => pct(m.zeroResultRate), best: 'zeroResultRate' },
];

function ResultRow({ r, k }: { r: EvaluationResult; k: number }) {
  const [open, setOpen] = useState<boolean>(false);
  return (
    <Fragment>
      <tr className={r.passed ? '' : 'is-failed'}>
        <td>
          <button type="button" className="ev-icon-btn" onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-label={`${open ? 'Hide' : 'Show'} details of ${r.caseRef}`}>
            {open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
          </button>
        </td>
        <td>
          <code>{r.caseRef}</code>
        </td>
        <th scope="row">{r.query}</th>
        <td>
          <StrategyChip strategy={r.strategy} />
        </td>
        <td>{score(r.metrics.precision5)}</td>
        <td>{score(r.metrics.recall5)}</td>
        <td>{score(r.metrics.ndcg5)}</td>
        <td>{ms(r.latencyMs)}</td>
        <td>
          {r.fallbackUsed ? <span className="ev-warn">Fallback ({r.fallbackReason})</span> : r.searchMode ? STRATEGY_LABELS[r.searchMode] : '—'}
        </td>
        <td>
          <PassBadge passed={r.passed} />
          {r.failureReason && <small className="ev-sub">{FAILURE_LABELS[r.failureReason]}</small>}
        </td>
      </tr>
      {open && (
        <tr className="ev-detail-row">
          <td colSpan={10}>
            <div className="ev-detail">
              <div>
                <h4>Expected ({r.expectedProducts.length})</h4>
                {r.expectedProducts.length === 0 ? (
                  <p className="aia-empty">None listed: judged by the intent criteria.</p>
                ) : (
                  <ul className="ev-plist">
                    {r.expectedProducts.map((p) => (
                      <li key={p.productId} className={r.missed.includes(p.productId) ? 'is-missed' : 'is-found'}>
                        <span className="ev-grade">G{p.grade}</span> {p.title ?? '(deleted product)'} {r.missed.includes(p.productId) ? <small>· not in top 10</small> : <small>· found</small>}
                      </li>
                    ))}
                  </ul>
                )}
                <p className="ev-meta">
                  Intent score {pct(r.intent.score)}
                  {r.intent.mismatchedCategories.length > 0 && <> · wrong categories: {r.intent.mismatchedCategories.join(', ')}</>}
                  {' · '}MRR {score(r.metrics.reciprocalRank)} · F1 {score(r.metrics.f1)} · {r.totalResults} results
                </p>
                {r.error && <p className="ev-form__error">{r.error}</p>}
              </div>
              <div>
                <h4>Returned (top {r.retrieved.length})</h4>
                {r.retrieved.length === 0 ? (
                  <p className="aia-empty">Nothing returned.</p>
                ) : (
                  <ol className="ev-plist">
                    {r.retrieved.map((p) => (
                      <li key={p.productId} className={p.grade > 0 ? 'is-relevant' : 'is-irrelevant'} data-in-k={p.rank <= k || undefined}>
                        <span className="ev-grade">{p.grade > 0 ? `G${p.grade}` : '–'}</span> {p.title}
                        <small>
                          {' '}
                          · {p.grade > 0 ? 'relevant' : 'irrelevant'}
                          {p.fitsIntent ? ' · fits intent' : ''}
                          {p.rank === k ? ' · end of top K' : ''}
                        </small>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </div>
          </td>
        </tr>
      )}
    </Fragment>
  );
}

export default function RunDetail({ runId, onBack, onChanged }: { runId: string; onBack: () => void; onChanged: () => void }) {
  const { notify } = useShop();
  const [run, setRun] = useState<EvaluationRun | null>(null);
  const [error, setError] = useState('');
  const [compare, setCompare] = useState<EvaluationCompareResponse | null>(null);
  const [against, setAgainst] = useState('');
  const [others, setOthers] = useState<EvaluationRunsResponse['runs']>([]);
  const [results, setResults] = useState<EvaluationResultsResponse | null>(null);
  const [resultsPage, setResultsPage] = useState(1);
  const [strategyFilter, setStrategyFilter] = useState<EvaluationStrategy | ''>('');
  const [passFilter, setPassFilter] = useState<'' | 'true' | 'false'>('');
  const [baselineFor, setBaselineFor] = useState<{ strategy: EvaluationStrategy; message: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const active = run?.status === 'queued' || run?.status === 'running';

  // The run, polled every 2 s while it goes on.
  useEffect(() => {
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      evaluationApi
        .getRun(runId)
        .then(({ run: r }) => {
          if (!alive) return;
          setRun(r);
          setError('');
          if (r.status === 'queued' || r.status === 'running') timer = setTimeout(load, 2000);
          else onChanged();
        })
        .catch((err) => alive && setError(readApiError(err).message));
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
    // onChanged is a stable callback from the page
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId]);

  const finished = run && !active;

  useEffect(() => {
    if (!finished || !run) return;
    const controller = new AbortController();
    evaluationApi
      .compare(runId, against || undefined, controller.signal)
      .then((res) => setCompare(res))
      .catch(() => setCompare(null));
    return () => controller.abort();
  }, [finished, runId, against, run]);

  useEffect(() => {
    if (!run) return;
    evaluationApi
      .runs({ datasetId: run.datasetId, status: 'completed', limit: 50 })
      .then((res) => setOthers(res.runs.filter((r) => r.id !== runId)))
      .catch(() => setOthers([]));
  }, [run?.datasetId, runId, finished]);

  useEffect(() => {
    setResultsPage(1);
  }, [strategyFilter, passFilter]);

  useEffect(() => {
    if (!run || run.progress.done === 0) return;
    const controller = new AbortController();
    evaluationApi
      .results(runId, { page: resultsPage, limit: 20, strategy: strategyFilter || undefined, passed: passFilter === '' ? undefined : passFilter === 'true' }, controller.signal)
      .then((res) => setResults(res))
      .catch(() => {});
    return () => controller.abort();
  }, [runId, resultsPage, strategyFilter, passFilter, run?.progress.done, run?.status]);

  const cancel = async () => {
    try {
      const { run: r } = await evaluationApi.cancel(runId);
      setRun(r);
      notify(r.status === 'cancelled' ? 'Run cancelled' : 'Stopping after the current search…', { variant: 'info' });
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
    }
  };

  const saveBaseline = async (strategy: EvaluationStrategy, force = false) => {
    setBusy(true);
    try {
      await evaluationApi.saveBaseline({ runId, strategy, force, ...(run?.label && { label: run.label }) });
      notify(`Saved as the ${STRATEGY_LABELS[strategy]} baseline`);
      setBaselineFor(null);
      onChanged();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'BASELINE_WORSE') setBaselineFor({ strategy, message: err.message });
      else notify(readApiError(err).message, { variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  if (error && !run) {
    return (
      <div className="hlp-admin-error" role="alert">
        <AlertCircle size={18} aria-hidden="true" />
        <span>{error}</span>
        <button type="button" className="btn btn--ghost btn--sm" onClick={onBack}>
          Back
        </button>
      </div>
    );
  }
  if (!run) return <div className="sa-skeleton sa-skeleton--table" />;

  const strategies = run.strategies.filter((s) => run.metrics[s]);

  return (
    <div className="ev-run">
      <div className="sa-section-head">
        <button type="button" className="btn btn--ghost btn--sm" onClick={onBack}>
          <ArrowLeft size={15} aria-hidden="true" /> All runs
        </button>
        <div className="ev-actions">
          {active && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => void cancel()} disabled={run.cancelRequested}>
              <CircleSlash size={15} aria-hidden="true" /> {run.cancelRequested ? 'Stopping…' : 'Cancel run'}
            </button>
          )}
        </div>
      </div>

      <section className="aia-section">
        <div className="ev-run__head">
          <div>
            <h3>{run.label || `Run of ${when(run.createdAt)}`}</h3>
            <p className="ev-meta">
              {run.datasetName} · {run.totalCases} case(s) · K = {run.k} · {run.strategies.map((s) => STRATEGY_LABELS[s]).join(', ')} · started {when(run.startedAt)}
              {run.completedAt && ` · finished ${when(run.completedAt)}`}
            </p>
          </div>
          <RunStatusBadge status={run.status} />
        </div>
        {active && <Progress done={run.progress.done} total={run.progress.total} />}
        {run.error && <p className="ev-form__error">{run.error}</p>}
        {run.catalogChanged && (
          <p className="ev-alert">
            <TriangleAlert size={15} aria-hidden="true" /> Products changed while this run went on: compare its strategies with care.
          </p>
        )}
        {run.config && (
          <p className="ev-meta">
            Model {run.config.embeddingModel} ({run.config.dimensions}d) · min. similarity {run.config.minSemanticScore} · RRF k {run.config.rrfK} · weights {run.config.semanticWeight}/{run.config.keywordWeight} · keywords via {run.config.keywordEngine === 'atlas_search' ? 'Atlas Search' : 'regex'}
            {!run.config.semanticAvailable && ` · semantic unavailable (${run.config.semanticUnavailableReason}): those cases fell back`}
          </p>
        )}
      </section>

      {strategies.length > 0 && (
        <section className="aia-section" aria-labelledby="ev-metrics">
          <h3 id="ev-metrics">Results by strategy</h3>
          <div className="aia-scroll">
            <table className="aia-table ev-metrics">
              <thead>
                <tr>
                  <th scope="col">Metric</th>
                  {strategies.map((s) => (
                    <th key={s} scope="col">
                      <StrategyChip strategy={s} />
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {ROWS.map((row) => (
                  <tr key={row.label}>
                    <th scope="row">{row.label}</th>
                    {strategies.map((s) => {
                      const isBest = row.best && compare?.best[row.best] === s;
                      return (
                        <td key={s} className={isBest ? 'is-best' : ''}>
                          {row.pick(run.metrics[s]!)}
                          {isBest && <span className="sr-only"> (best)</span>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {strategies.length > 1 && <p className="aia-note">Highlighted: the best strategy for that metric in this run (same cases, same settings).</p>}
          {run.status === 'completed' && (
            <div className="ev-actions ev-actions--left">
              {strategies.map((s) => (
                <button key={s} type="button" className="btn btn--ghost btn--sm" disabled={busy} onClick={() => void saveBaseline(s)}>
                  <Bookmark size={15} aria-hidden="true" /> Save {STRATEGY_LABELS[s]} as baseline
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {strategies.length > 1 && compare && (
        <section className="aia-section" aria-labelledby="ev-compare">
          <h3 id="ev-compare">Strategy comparison</h3>
          <StrategyBars rows={compare.strategies} />
        </section>
      )}

      {run.violations.length > 0 && (
        <section className="aia-section" aria-labelledby="ev-violations">
          <h3 id="ev-violations">
            <TriangleAlert size={18} aria-hidden="true" /> Performance targets missed
          </h3>
          <ul className="aia-list">
            {run.violations.map((v) => (
              <li key={`${v.strategy}-${v.metric}`}>
                <span>
                  {STRATEGY_LABELS[v.strategy]} · {v.metric === 'avgLatency' ? 'Average latency' : v.metric === 'p95Latency' ? 'P95 latency' : 'Error rate'}
                </span>
                <strong>
                  {v.metric === 'errorRate' ? pct(v.value) : ms(v.value)} <small>(target {v.metric === 'errorRate' ? pct(v.limit) : ms(v.limit)})</small>
                </strong>
              </li>
            ))}
          </ul>
        </section>
      )}

      {finished && (
        <section className="aia-section" aria-labelledby="ev-regression">
          <div className="sa-section-head">
            <h3 id="ev-regression">Regression check</h3>
            <label className="ev-inline">
              <span>Compare with</span>
              <select value={against} onChange={(e) => setAgainst(e.target.value)}>
                <option value="">The baseline</option>
                {others.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.label || `Run of ${when(o.completedAt)}`}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {!compare?.against || compare.against.reports.length === 0 ? (
            <p className="aia-empty">{against ? 'That run has none of these strategies.' : 'No baseline for these strategies yet. Save a known-good run as baseline to track regressions.'}</p>
          ) : (
            compare.against.reports.map((rep) => (
              <div key={rep.strategy} className="ev-regression">
                <p className="ev-meta">
                  <StrategyChip strategy={rep.strategy} /> against {compare.against!.kind === 'baseline' ? 'baseline' : 'run'} “{rep.baselineLabel}” · threshold {(rep.threshold * 100).toFixed(1)}% ·{' '}
                  <strong className={rep.regressions ? 'ev-bad' : 'ev-good'}>
                    {rep.regressions} regression{rep.regressions === 1 ? '' : 's'}
                  </strong>
                  , {rep.improvements} improvement{rep.improvements === 1 ? '' : 's'}
                </p>
                <div className="aia-scroll">
                  <table className="aia-table">
                    <thead>
                      <tr>
                        <th scope="col">Metric</th>
                        <th scope="col">Before</th>
                        <th scope="col">Now</th>
                        <th scope="col">Change</th>
                        <th scope="col">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rep.changes.map((c) => (
                        <tr key={c.metric} className={c.status === 'regressed' ? 'is-failed' : ''}>
                          <th scope="row">{METRIC_LABELS[c.metric]}</th>
                          <td>{metricText(c.metric, c.baseline)}</td>
                          <td>{metricText(c.metric, c.current)}</td>
                          <td>{changeText(c)}</td>
                          <td>
                            <span className={`ev-change is-${c.status}`}>{c.status === 'not_comparable' ? 'n/a' : c.status}</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ))
          )}
        </section>
      )}

      <section className="aia-section" aria-labelledby="ev-results">
        <div className="sa-section-head">
          <h3 id="ev-results">Case results</h3>
          <div className="ev-filters">
            <select aria-label="Strategy" value={strategyFilter} onChange={(e) => setStrategyFilter(e.target.value as EvaluationStrategy | '')}>
              <option value="">All strategies</option>
              {run.strategies.map((s) => (
                <option key={s} value={s}>
                  {STRATEGY_LABELS[s]}
                </option>
              ))}
            </select>
            <select aria-label="Pass or fail" value={passFilter} onChange={(e) => setPassFilter(e.target.value as '' | 'true' | 'false')}>
              <option value="">Passed and failed</option>
              <option value="false">Failed only</option>
              <option value="true">Passed only</option>
            </select>
          </div>
        </div>
        {!results ? (
          <p className="aia-empty">{active ? 'Results appear here as the run goes on.' : 'No results.'}</p>
        ) : results.results.length === 0 ? (
          <p className="aia-empty">No results match.</p>
        ) : (
          <>
            <div className="aia-scroll">
              <table className="aia-table ev-results">
                <thead>
                  <tr>
                    <th scope="col">
                      <span className="sr-only">Details</span>
                    </th>
                    <th scope="col">Case</th>
                    <th scope="col">Query</th>
                    <th scope="col">Strategy</th>
                    <th scope="col">P@5</th>
                    <th scope="col">R@5</th>
                    <th scope="col">NDCG@5</th>
                    <th scope="col">Latency</th>
                    <th scope="col">Mode</th>
                    <th scope="col">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {results.results.map((r) => (
                    <ResultRow key={r.id} r={r} k={run.k} />
                  ))}
                </tbody>
              </table>
            </div>
            {results.pages > 1 && <Pager page={results.page} pages={results.pages} disabled={false} onPage={setResultsPage} />}
          </>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(baselineFor)}
        title="Replace a better baseline?"
        message={baselineFor?.message ?? ''}
        confirmLabel="Save anyway"
        busy={busy}
        onConfirm={() => baselineFor && void saveBaseline(baselineFor.strategy, true)}
        onCancel={() => setBaselineFor(null)}
      />
    </div>
  );
}
