import type { EvaluationDataset, EvaluationOverviewResponse, EvaluationRun, EvaluationRunsResponse } from '@shopsphere/shared';
import { AlertCircle, Activity, Clock, Database, FlaskConical, Gauge, ListChecks, Play, Plus, Target, TrendingDown, TrendingUp, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { evaluationApi } from '../../api/assistantEvaluationApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import ChartCard from '../../components/admin/ChartCard.tsx';
import StatisticsCard from '../../components/admin/StatisticsCard.tsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.tsx';
import Pager from '../../components/common/Pager.tsx';
import CaseManager from '../../components/evaluation/CaseManager.tsx';
import { PassFailBars, StrategyBars, TrendChart } from '../../components/evaluation/EvaluationCharts.tsx';
import { ms, Progress, RunStatusBadge, score, STRATEGY_LABELS, StrategyChip, when } from '../../components/evaluation/evaluationUi.tsx';
import RunDetail from '../../components/evaluation/RunDetail.tsx';
import RunStarter from '../../components/evaluation/RunStarter.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';

// /admin/assistant-evaluation (docs/ASSISTANT_EVALUATION.md): measures Smart search with test queries whose good answers
// are known. Cases are run in the background against the live search service; every figure comes from stored results.

type Tab = 'overview' | 'cases' | 'runs';
const DATASET_KEY = 'ss_eval_dataset';

const fixed3 = (n: number) => n.toFixed(3);

export default function AdminAssistantEvaluationPage() {
  const { notify } = useShop();
  const [tab, setTab] = useState<Tab>('overview');
  const [datasets, setDatasets] = useState<EvaluationDataset[] | null>(null);
  const [datasetId, setDatasetId] = useState(() => localStorage.getItem(DATASET_KEY) ?? '');
  const [datasetError, setDatasetError] = useState('');
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [deletingDataset, setDeletingDataset] = useState(false);
  const [overview, setOverview] = useState<EvaluationOverviewResponse | null>(null);
  const [overviewError, setOverviewError] = useState('');
  const [runs, setRuns] = useState<EvaluationRunsResponse | null>(null);
  const [runsPage, setRunsPage] = useState(1);
  const [openRun, setOpenRun] = useState<string | null>(null);
  const [starter, setStarter] = useState<{ caseIds?: string[] } | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    document.title = 'Search evaluation | ShopSphere Admin';
  }, []);

  const refresh = useCallback(() => setVersion((n) => n + 1), []);

  // Datasets; the last one used is chosen again.
  useEffect(() => {
    evaluationApi
      .datasets()
      .then(({ datasets: list }) => {
        setDatasets(list);
        setDatasetError('');
        setDatasetId((id) => (list.some((d) => d.id === id) ? id : (list[0]?.id ?? '')));
      })
      .catch((err) => setDatasetError(readApiError(err).message));
  }, [version]);

  useEffect(() => {
    if (datasetId) localStorage.setItem(DATASET_KEY, datasetId);
  }, [datasetId]);

  // Overview, polled every 3 s while a run is going on.
  useEffect(() => {
    if (!datasetId) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = () =>
      evaluationApi
        .overview(datasetId)
        .then((res) => {
          if (!alive) return;
          setOverview(res);
          setOverviewError('');
          if (res.active.length) timer = setTimeout(load, 3000);
        })
        .catch((err) => alive && setOverviewError(readApiError(err).message));
    void load();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [datasetId, version]);

  // Runs list (and the case categories for the run form).
  useEffect(() => {
    if (!datasetId) return;
    const controller = new AbortController();
    evaluationApi
      .runs({ datasetId, page: runsPage, limit: 10 }, controller.signal)
      .then((res) => setRuns(res))
      .catch(() => {});
    evaluationApi
      .cases({ datasetId, limit: 1 }, controller.signal)
      .then((res) => setCategories(res.categories))
      .catch(() => {});
    return () => controller.abort();
  }, [datasetId, runsPage, version, overview?.active.length]);

  const createDataset = async (e: FormEvent) => {
    e.preventDefault();
    if (newName.trim().length < 2) return;
    setBusy(true);
    try {
      const { dataset } = await evaluationApi.createDataset({ name: newName.trim() });
      setDatasetId(dataset.id);
      setNewName('');
      setCreating(false);
      notify('Dataset created');
      refresh();
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const deleteDataset = async () => {
    setBusy(true);
    try {
      await evaluationApi.deleteDataset(datasetId);
      notify('Dataset deleted');
      setDeletingDataset(false);
      setDatasetId('');
      refresh();
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const started = (run: EvaluationRun) => {
    setStarter(null);
    setTab('runs');
    setOpenRun(run.id);
    notify('Evaluation queued: it runs in the background', { variant: 'info' });
    refresh();
  };

  const dataset = datasets?.find((d) => d.id === datasetId);
  const enabled = overview?.enabled ?? true;
  const latest = overview?.latest;
  const m = latest?.metrics;
  const loading = !overview && !overviewError;
  const activeRun = overview?.active[0];
  const latestRows = latest ? latest.run.strategies.filter((s) => latest.run.metrics[s]).map((s) => ({ strategy: s, metrics: latest.run.metrics[s]! })) : [];

  return (
    <AccountPanel
      title="Search evaluation"
      description="Measure Smart search with test queries whose right answers you know: relevance (precision, recall, F1, MRR, NDCG), intent, speed and reliability, and compare strategies and versions over time."
      action={
        datasetId && (
          <button type="button" className="btn btn--primary btn--sm" disabled={!enabled || Boolean(activeRun) || !dataset?.activeCount} onClick={() => setStarter({})} title={activeRun ? 'A run is going on' : !dataset?.activeCount ? 'Add active test cases first' : undefined}>
            <Play size={15} aria-hidden="true" /> Run evaluation
          </button>
        )
      }
    >
      <div className="aia sa ev">
        {!enabled && (
          <p className="ev-alert">
            <AlertCircle size={15} aria-hidden="true" /> The evaluation suite is turned off (ASSISTANT_EVALUATION_ENABLED=false). Past results can be viewed; nothing can be changed or run.
          </p>
        )}

        <div className="ev-datasets">
          <span className="dash-filter__label">
            <Database size={16} aria-hidden="true" /> Dataset
          </span>
          {datasetError ? (
            <span className="ev-form__error">{datasetError}</span>
          ) : datasets === null ? (
            <span className="ev-meta">Loading…</span>
          ) : (
            <>
              {datasets.length > 0 && (
                <select aria-label="Dataset" value={datasetId} onChange={(e) => { setDatasetId(e.target.value); setOpenRun(null); setRunsPage(1); }}>
                  {datasets.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.activeCount}/{d.caseCount} active)
                    </option>
                  ))}
                </select>
              )}
              {creating ? (
                <form className="ev-inline" onSubmit={createDataset}>
                  <input autoFocus aria-label="New dataset name" placeholder="e.g. Core catalogue queries" value={newName} maxLength={80} onChange={(e) => setNewName(e.target.value)} />
                  <button type="submit" className="btn btn--primary btn--sm" disabled={busy || newName.trim().length < 2}>
                    Create
                  </button>
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => setCreating(false)}>
                    Cancel
                  </button>
                </form>
              ) : (
                <button type="button" className="btn btn--ghost btn--sm" disabled={!enabled} onClick={() => setCreating(true)}>
                  <Plus size={15} aria-hidden="true" /> New dataset
                </button>
              )}
              {dataset && (
                <button type="button" className="ev-icon-btn is-danger" disabled={!enabled} onClick={() => setDeletingDataset(true)} title="Delete dataset" aria-label={`Delete dataset ${dataset.name}`}>
                  <Trash2 size={15} />
                </button>
              )}
            </>
          )}
        </div>

        {datasets && datasets.length === 0 && !creating ? (
          <EmptyState
            icon={<FlaskConical size={28} />}
            title="Start with a dataset"
            action={
              <button type="button" className="btn btn--primary" disabled={!enabled} onClick={() => setCreating(true)}>
                <Plus size={15} aria-hidden="true" /> New dataset
              </button>
            }
          >
            A dataset is a set of test queries, each with the products a good answer contains. Results are always compared on the same dataset.
          </EmptyState>
        ) : (
          datasetId && (
            <>
              {activeRun && (
                <div className="ev-active">
                  <div>
                    <RunStatusBadge status={activeRun.status} /> <strong>{activeRun.label || 'Evaluation run'}</strong> · {activeRun.strategies.map((s) => STRATEGY_LABELS[s]).join(', ')}
                  </div>
                  <Progress done={activeRun.progress.done} total={activeRun.progress.total} />
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => { setTab('runs'); setOpenRun(activeRun.id); }}>
                    Follow the run
                  </button>
                </div>
              )}

              <div className="hlp-tabs" role="tablist" aria-label="Sections">
                {(
                  [
                    ['overview', 'Overview'],
                    ['cases', 'Test cases'],
                    ['runs', 'Runs'],
                  ] as const
                ).map(([value, text]) => (
                  <button key={value} type="button" role="tab" aria-selected={tab === value} className={tab === value ? 'is-active' : ''} onClick={() => { setTab(value); if (value === 'runs') setOpenRun(null); }}>
                    {text}
                  </button>
                ))}
              </div>

              {tab === 'overview' &&
                (overviewError ? (
                  <div className="hlp-admin-error" role="alert">
                    <AlertCircle size={18} aria-hidden="true" />
                    <span>{overviewError}</span>
                    <button type="button" className="btn btn--ghost btn--sm" onClick={refresh}>
                      Try again
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="sa-stats">
                      <StatisticsCard title="Evaluation runs" value={overview ? overview.totals.runs : '—'} icon={Activity} loading={loading} hint={overview?.baselines.length ? `${overview.baselines.length} baseline(s) set` : 'No baseline yet'} />
                      <StatisticsCard title="Test cases" value={overview ? overview.totals.cases : '—'} icon={ListChecks} tone="info" loading={loading} hint={overview ? `${overview.totals.activeCases} active` : undefined} />
                      <StatisticsCard title="Precision@5" value={m ? score(m.precision5) : '—'} icon={Target} tone="primary" loading={loading} hint={latest ? `Last run · ${STRATEGY_LABELS[latest.strategy]}` : 'No completed run yet'} />
                      <StatisticsCard title="Recall@5" value={m ? score(m.recall5) : '—'} icon={Target} tone="info" loading={loading} hint={m ? `Recall@10 ${score(m.recall10)}` : undefined} />
                      <StatisticsCard title="F1@K" value={m ? score(m.f1) : '—'} icon={Gauge} tone="accent" loading={loading} hint={latest ? `K = ${latest.run.k}` : undefined} />
                      <StatisticsCard title="MRR" value={m ? score(m.mrr) : '—'} icon={TrendingUp} tone="success" loading={loading} hint={m ? `Hit rate ${m.hitRate === null ? '—' : `${(m.hitRate * 100).toFixed(1)}%`}` : undefined} />
                      <StatisticsCard title="NDCG@5" value={m ? score(m.ndcg5) : '—'} icon={TrendingUp} tone="primary" loading={loading} hint={m ? `NDCG@10 ${score(m.ndcg10)}` : undefined} />
                      <StatisticsCard title="Avg. latency" value={m ? ms(m.latency.avg) : '—'} icon={Clock} tone="warning" loading={loading} hint={m ? `P95 ${ms(m.latency.p95)}` : undefined} />
                      <StatisticsCard title="Regressions" value={overview ? overview.regressionCount : '—'} icon={TrendingDown} tone={overview?.regressionCount ? 'danger' : 'success'} loading={loading} hint="Metrics worse than baseline in the last run" />
                    </div>

                    <div className="sa-grid">
                      <ChartCard title="Precision@5" subtitle="Last runs, per strategy" busy={loading}>
                        <TrendChart points={overview?.trend ?? []} value={(p) => p.precision5} format={fixed3} label="Precision at 5 over runs" maxValue={1} />
                      </ChartCard>
                      <ChartCard title="Recall@5" subtitle="Last runs, per strategy" busy={loading}>
                        <TrendChart points={overview?.trend ?? []} value={(p) => p.recall5} format={fixed3} label="Recall at 5 over runs" maxValue={1} />
                      </ChartCard>
                      <ChartCard title="F1 score" subtitle="Last runs, per strategy" busy={loading}>
                        <TrendChart points={overview?.trend ?? []} value={(p) => p.f1} format={fixed3} label="F1 over runs" maxValue={1} />
                      </ChartCard>
                      <ChartCard title="NDCG@5" subtitle="Last runs, per strategy" busy={loading}>
                        <TrendChart points={overview?.trend ?? []} value={(p) => p.ndcg5} format={fixed3} label="NDCG at 5 over runs" maxValue={1} />
                      </ChartCard>
                      <ChartCard title="Search latency" subtitle="Average per run" busy={loading}>
                        <TrendChart points={overview?.trend ?? []} value={(p) => p.avgLatency} format={(n) => ms(n)} label="Average latency over runs" />
                      </ChartCard>
                      <ChartCard title="Passed vs failed cases" subtitle="Per run, all strategies" busy={loading}>
                        <PassFailBars points={overview?.trend ?? []} />
                      </ChartCard>
                      <ChartCard title="Semantic vs keyword vs hybrid" subtitle={latest ? `Last run: ${latest.run.label || when(latest.run.completedAt)}` : 'Last run'} busy={loading} className="ev-span">
                        <StrategyBars rows={latestRows.length > 1 ? latestRows : []} />
                      </ChartCard>
                    </div>

                    {overview && overview.baselines.length > 0 && (
                      <section className="aia-section" aria-labelledby="ev-baselines">
                        <h3 id="ev-baselines">Baselines</h3>
                        <ul className="aia-list">
                          {overview.baselines.map((b) => (
                            <li key={b.id}>
                              <span>
                                <StrategyChip strategy={b.strategy} /> {b.label} · saved {when(b.createdAt)}
                              </span>
                              <strong>
                                P@5 {score(b.metrics.precision5)} · NDCG@5 {score(b.metrics.ndcg5)} · {ms(b.metrics.latency.avg)}
                              </strong>
                            </li>
                          ))}
                        </ul>
                      </section>
                    )}
                  </>
                ))}

              {tab === 'cases' && <CaseManager datasetId={datasetId} disabled={!enabled} onRun={(caseIds) => setStarter({ caseIds })} onChanged={refresh} />}

              {tab === 'runs' &&
                (openRun ? (
                  <RunDetail key={openRun} runId={openRun} onBack={() => setOpenRun(null)} onChanged={refresh} />
                ) : (
                  <section className="aia-section" aria-labelledby="ev-runs">
                    <h3 id="ev-runs">Runs</h3>
                    {!runs ? (
                      <div className="sa-skeleton sa-skeleton--table" />
                    ) : runs.runs.length === 0 ? (
                      <p className="aia-empty">No runs yet. Add test cases, then run the evaluation.</p>
                    ) : (
                      <>
                        <div className="aia-scroll">
                          <table className="aia-table">
                            <thead>
                              <tr>
                                <th scope="col">Run</th>
                                <th scope="col">Strategies</th>
                                <th scope="col">Cases</th>
                                <th scope="col">Status</th>
                                <th scope="col">P@5</th>
                                <th scope="col">NDCG@5</th>
                                <th scope="col">Regressions</th>
                                <th scope="col">Started</th>
                              </tr>
                            </thead>
                            <tbody>
                              {runs.runs.map((r) => {
                                const first = r.strategies.find((s) => r.metrics[s]);
                                const regressions = r.regression.reduce((n, x) => n + x.regressions, 0);
                                return (
                                  <tr key={r.id}>
                                    <th scope="row">
                                      <button type="button" className="ev-link" onClick={() => setOpenRun(r.id)}>
                                        {r.label || `Run of ${when(r.createdAt)}`}
                                      </button>
                                    </th>
                                    <td>
                                      {r.strategies.map((s) => (
                                        <StrategyChip key={s} strategy={s} />
                                      ))}
                                    </td>
                                    <td>{r.totalCases}</td>
                                    <td>
                                      <RunStatusBadge status={r.status} />
                                      {(r.status === 'running' || r.status === 'queued') && <small className="ev-sub">{r.progress.done}/{r.progress.total}</small>}
                                    </td>
                                    <td>{first ? score(r.metrics[first]!.precision5) : '—'}</td>
                                    <td>{first ? score(r.metrics[first]!.ndcg5) : '—'}</td>
                                    <td className={regressions ? 'ev-bad' : ''}>{r.status === 'completed' ? (r.regression.length ? regressions : '—') : '—'}</td>
                                    <td>{when(r.startedAt ?? r.createdAt)}</td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        {runs.pages > 1 && <Pager page={runs.page} pages={runs.pages} disabled={false} onPage={setRunsPage} />}
                      </>
                    )}
                  </section>
                ))}
            </>
          )
        )}

        {starter && datasetId && (
          <div className="ev-overlay" role="dialog" aria-modal="true" aria-label="Run evaluation" onClick={(e) => e.target === e.currentTarget && setStarter(null)}>
            <RunStarter datasetId={datasetId} categories={categories} defaultK={overview?.settings.defaultK ?? 5} caseIds={starter.caseIds} onClose={() => setStarter(null)} onStarted={started} />
          </div>
        )}

        <ConfirmDialog
          open={deletingDataset}
          title={`Delete “${dataset?.name ?? ''}”?`}
          message="Its test cases, runs, results and baselines are deleted too. This can’t be undone."
          confirmLabel="Delete dataset"
          busy={busy}
          onConfirm={() => void deleteDataset()}
          onCancel={() => setDeletingDataset(false)}
        />
      </div>
    </AccountPanel>
  );
}
