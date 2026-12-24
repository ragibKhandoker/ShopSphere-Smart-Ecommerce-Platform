import type { EvaluationCase, EvaluationCaseRequest, EvaluationCasesResponse, EvaluationPriority } from '@shopsphere/shared';
import { AlertCircle, ClipboardList, Pencil, Play, Plus, Search, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { evaluationApi } from '../../api/assistantEvaluationApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';
import Pager from '../common/Pager.tsx';
import CaseForm from './CaseForm.tsx';

// Test cases of a dataset (docs/ASSISTANT_EVALUATION.md): filter, create, edit, (de)activate, delete with a
// confirmation, and run one case or the chosen ones.

interface CaseManagerProps {
  datasetId: string;
  disabled: boolean;
  /** Start a run of these cases (the parent asks for strategies and shows progress). */
  onRun: (caseIds: string[]) => void;
  onChanged: () => void;
}

export default function CaseManager({ datasetId, disabled, onRun, onChanged }: CaseManagerProps) {
  const { notify } = useShop();
  const [data, setData] = useState<EvaluationCasesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [priority, setPriority] = useState<EvaluationPriority | ''>('');
  const [activeFilter, setActiveFilter] = useState<'' | 'true' | 'false'>('');
  const [editing, setEditing] = useState<EvaluationCase | 'new' | null>(null);
  const [deleting, setDeleting] = useState<EvaluationCase | null>(null);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reload, setReload] = useState(0);

  useEffect(() => {
    setPage(1);
    setSelected(new Set());
  }, [datasetId, search, category, priority, activeFilter]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const t = setTimeout(() => {
      evaluationApi
        .cases({ datasetId, page, limit: 20, search: search.trim() || undefined, queryCategory: category || undefined, priority: priority || undefined, active: activeFilter === '' ? undefined : activeFilter === 'true' }, controller.signal)
        .then((res) => !controller.signal.aborted && setData(res))
        .catch((err) => !controller.signal.aborted && setError(readApiError(err).message))
        .finally(() => !controller.signal.aborted && setLoading(false));
    }, 250);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [datasetId, page, search, category, priority, activeFilter, reload]);

  const refresh = () => {
    setReload((n) => n + 1);
    onChanged();
  };

  const save = async (body: EvaluationCaseRequest) => {
    if (editing && editing !== 'new') {
      const { datasetId: _d, ...update } = body;
      await evaluationApi.updateCase(editing.id, update);
      notify('Test case saved');
    } else {
      await evaluationApi.createCase(body);
      notify('Test case created');
    }
    setEditing(null);
    refresh();
  };

  const toggle = async (c: EvaluationCase) => {
    try {
      await evaluationApi.updateCase(c.id, { active: !c.active });
      refresh();
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
    }
  };

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      await evaluationApi.deleteCase(deleting.id);
      notify(`${deleting.caseId} deleted`);
      setDeleting(null);
      refresh();
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const pick = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  if (editing) {
    return <CaseForm datasetId={datasetId} initial={editing === 'new' ? null : editing} onCancel={() => setEditing(null)} onSave={save} />;
  }

  const cases = data?.cases ?? [];
  const allOnPage = cases.length > 0 && cases.every((c) => selected.has(c.id));

  return (
    <section className="aia-section" aria-labelledby="ev-cases">
      <div className="sa-section-head">
        <h3 id="ev-cases">
          <ClipboardList size={18} aria-hidden="true" /> Test cases {data && <small className="ev-count">{data.total}</small>}
        </h3>
        <div className="ev-actions">
          {selected.size > 0 && (
            <button type="button" className="btn btn--ghost btn--sm" disabled={disabled} onClick={() => onRun([...selected])}>
              <Play size={15} aria-hidden="true" /> Run {selected.size} selected
            </button>
          )}
          <button type="button" className="btn btn--primary btn--sm" disabled={disabled} onClick={() => setEditing('new')}>
            <Plus size={15} aria-hidden="true" /> New test case
          </button>
        </div>
      </div>

      <div className="ev-filters">
        <label className="ev-filters__search">
          <Search size={15} aria-hidden="true" />
          <span className="sr-only">Search test cases</span>
          <input type="search" placeholder="Search queries or ids…" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <select aria-label="Query category" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All categories</option>
          {(data?.categories ?? []).map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <select aria-label="Priority" value={priority} onChange={(e) => setPriority(e.target.value as EvaluationPriority | '')}>
          <option value="">Any priority</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>
        <select aria-label="Status" value={activeFilter} onChange={(e) => setActiveFilter(e.target.value as '' | 'true' | 'false')}>
          <option value="">Active and inactive</option>
          <option value="true">Active</option>
          <option value="false">Inactive</option>
        </select>
      </div>

      {error ? (
        <div className="hlp-admin-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setReload((n) => n + 1)}>
            Try again
          </button>
        </div>
      ) : loading && !data ? (
        <div className="sa-skeleton sa-skeleton--table" />
      ) : cases.length === 0 ? (
        <div className="empty-state">
          <strong>No test cases {search || category || priority || activeFilter ? 'match these filters' : 'yet'}</strong>
          <p>A test case is a query and the products a good answer contains. Add a few typical searches of your shoppers.</p>
          {!disabled && (
            <button type="button" className="btn btn--primary" onClick={() => setEditing('new')}>
              <Plus size={15} aria-hidden="true" /> New test case
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="aia-scroll">
            <table className={`aia-table ev-table${loading ? ' is-busy' : ''}`}>
              <thead>
                <tr>
                  <th scope="col">
                    <input
                      type="checkbox"
                      aria-label="Choose every case on this page"
                      checked={allOnPage}
                      onChange={() => setSelected((s) => {
                        const next = new Set(s);
                        for (const c of cases) {
                          if (allOnPage) next.delete(c.id);
                          else next.add(c.id);
                        }
                        return next;
                      })}
                    />
                  </th>
                  <th scope="col">Case</th>
                  <th scope="col">Query</th>
                  <th scope="col">Category</th>
                  <th scope="col">Expected</th>
                  <th scope="col">Priority</th>
                  <th scope="col">Active</th>
                  <th scope="col">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {cases.map((c) => (
                  <tr key={c.id} className={c.active ? '' : 'is-unused'}>
                    <td>
                      <input type="checkbox" aria-label={`Choose ${c.caseId}`} checked={selected.has(c.id)} onChange={() => pick(c.id)} />
                    </td>
                    <td>
                      <code>{c.caseId}</code>
                    </td>
                    <th scope="row">
                      {c.query}
                      {c.expectedIntent && <small className="ev-sub">{c.expectedIntent}</small>}
                    </th>
                    <td>{c.queryCategory}</td>
                    <td>
                      {c.expectedProducts.length} product{c.expectedProducts.length === 1 ? '' : 's'}
                      {c.expectedProducts.some((p) => !p.listed) && <small className="ev-warn"> · some not in the shop</small>}
                      {(c.expectedCategories.length > 0 || c.expectedAttributes.length > 0 || c.maxPrice !== null) && <small className="ev-sub">+ intent criteria</small>}
                    </td>
                    <td>
                      <span className={`ev-priority is-${c.priority}`}>{c.priority}</span>
                    </td>
                    <td>
                      <label className="ev-switch">
                        <input type="checkbox" role="switch" checked={c.active} disabled={disabled} onChange={() => void toggle(c)} aria-label={`${c.caseId} active`} />
                        <span aria-hidden="true" />
                      </label>
                    </td>
                    <td className="ev-row-actions">
                      <button type="button" className="ev-icon-btn" disabled={disabled} onClick={() => onRun([c.id])} title="Run this case" aria-label={`Run ${c.caseId}`}>
                        <Play size={15} />
                      </button>
                      <button type="button" className="ev-icon-btn" disabled={disabled} onClick={() => setEditing(c)} title="Edit" aria-label={`Edit ${c.caseId}`}>
                        <Pencil size={15} />
                      </button>
                      <button type="button" className="ev-icon-btn is-danger" disabled={disabled} onClick={() => setDeleting(c)} title="Delete" aria-label={`Delete ${c.caseId}`}>
                        <Trash2 size={15} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {data && data.pages > 1 && <Pager page={data.page} pages={data.pages} disabled={loading} onPage={setPage} />}
        </>
      )}

      <ConfirmDialog
        open={Boolean(deleting)}
        title={`Delete ${deleting?.caseId ?? 'test case'}?`}
        message={`“${deleting?.query ?? ''}” will be removed from the dataset. Past results keep their copy of it.`}
        confirmLabel="Delete test case"
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setDeleting(null)}
      />
    </section>
  );
}
