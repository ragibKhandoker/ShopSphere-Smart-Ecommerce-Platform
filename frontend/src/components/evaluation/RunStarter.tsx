import type { EvaluationPriority, EvaluationRun, EvaluationSelection, EvaluationStrategy } from '@shopsphere/shared';
import { Play, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { evaluationApi } from '../../api/assistantEvaluationApi.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { STRATEGIES, STRATEGY_LABELS } from './evaluationUi.tsx';

// Queues a run (docs/ASSISTANT_EVALUATION.md): which cases, which strategies (several = a comparison on the same cases),
// K and whether prices said in words are read. The run goes on in the background; the page follows its progress.

interface RunStarterProps {
  datasetId: string;
  categories: string[];
  defaultK: number;
  /** Cases chosen in the case list (a single case, or several). */
  caseIds?: string[];
  onClose: () => void;
  onStarted: (run: EvaluationRun) => void;
}

type Kind = EvaluationSelection['type'];

export default function RunStarter({ datasetId, categories, defaultK, caseIds, onClose, onStarted }: RunStarterProps) {
  const [strategies, setStrategies] = useState<EvaluationStrategy[]>(['hybrid']);
  const [kind, setKind] = useState<Kind>(caseIds?.length ? 'cases' : 'all');
  const [category, setCategory] = useState(categories[0] ?? '');
  const [priority, setPriority] = useState<EvaluationPriority>('high');
  const [k, setK] = useState(defaultK);
  const [useHints, setUseHints] = useState(true);
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const toggle = (s: EvaluationStrategy) => setStrategies((list) => (list.includes(s) ? list.filter((x) => x !== s) : [...list, s]));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!strategies.length) return setError('Choose at least one strategy.');
    const selection: EvaluationSelection =
      kind === 'cases' ? { type: 'cases', caseIds: caseIds ?? [] } : kind === 'category' ? { type: 'category', queryCategory: category } : kind === 'priority' ? { type: 'priority', priority } : { type: 'all' };
    setBusy(true);
    setError('');
    try {
      const { run } = await evaluationApi.run({ datasetId, strategies, selection, k, useHints, ...(label.trim() && { label: label.trim() }) });
      onStarted(run);
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="ev-form ev-starter" onSubmit={submit}>
      <header className="ev-form__head">
        <h3>Run evaluation</h3>
        <button type="button" className="ev-icon-btn" onClick={onClose} aria-label="Close">
          <X size={18} />
        </button>
      </header>
      {error && (
        <p className="ev-form__error" role="alert">
          {error}
        </p>
      )}
      <fieldset className="ev-fieldset">
        <legend>Strategies</legend>
        <div className="ev-checks">
          {STRATEGIES.map((s) => (
            <label key={s} className="ev-check">
              <input type="checkbox" checked={strategies.includes(s)} onChange={() => toggle(s)} />
              <span>{STRATEGY_LABELS[s]}</span>
            </label>
          ))}
        </div>
        <small>Choose two or three to compare them on the same cases, with the same settings.</small>
      </fieldset>
      <fieldset className="ev-fieldset">
        <legend>Cases</legend>
        <div className="ev-checks">
          {caseIds?.length ? (
            <label className="ev-check">
              <input type="radio" name="ev-kind" checked={kind === 'cases'} onChange={() => setKind('cases')} />
              <span>
                {caseIds.length === 1 ? 'The chosen case' : `The ${caseIds.length} chosen cases`}
              </span>
            </label>
          ) : null}
          <label className="ev-check">
            <input type="radio" name="ev-kind" checked={kind === 'all'} onChange={() => setKind('all')} />
            <span>All active cases</span>
          </label>
          <label className="ev-check">
            <input type="radio" name="ev-kind" checked={kind === 'category'} onChange={() => setKind('category')} disabled={!categories.length} />
            <span>A category</span>
          </label>
          {kind === 'category' && (
            <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
              {categories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}
          <label className="ev-check">
            <input type="radio" name="ev-kind" checked={kind === 'priority'} onChange={() => setKind('priority')} />
            <span>A priority</span>
          </label>
          {kind === 'priority' && (
            <select aria-label="Priority" value={priority} onChange={(e) => setPriority(e.target.value as EvaluationPriority)}>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          )}
        </div>
      </fieldset>
      <div className="ev-form__grid">
        <label className="ev-field">
          <span>K (pass/fail, F1, hit rate)</span>
          <select value={k} onChange={(e) => setK(Number(e.target.value))}>
            {[3, 5, 10].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <label className="ev-field">
          <span>Label (optional)</span>
          <input value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. after new embedding model" />
        </label>
      </div>
      <label className="ev-check">
        <input type="checkbox" checked={useHints} onChange={(e) => setUseHints(e.target.checked)} />
        <span>Read prices and “in stock” from the query’s words, as the shop does</span>
      </label>
      <p className="aia-note">Runs use the live search service in the background, one search at a time, without touching shoppers’ analytics or result cache.</p>
      <div className="ev-form__actions">
        <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
          Cancel
        </button>
        <button type="submit" className="btn btn--primary" disabled={busy}>
          <Play size={15} aria-hidden="true" /> {busy ? 'Queuing…' : 'Start run'}
        </button>
      </div>
    </form>
  );
}
