import type { ModerationCategory, ModerationPreviewResponse, ModerationRule } from '@shopsphere/shared';
import { AlertCircle, FlaskConical, Loader2, Lock, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { moderationApi } from '../../api/moderationApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';
import { ACTION_LABELS, CATEGORY_LABELS, CategoryChips, ModerationStatusBadge, SeverityBadge, pct } from './moderationUi.tsx';
import RuleForm from './RuleForm.tsx';

// Admin > Listing moderation > Rules: the policy. Built-in rules can be tuned and turned off, never deleted;
// protected ones need a reason to be weakened. "Test a listing" runs the rules on a text without saving anything.

function RuleTester() {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ModerationPreviewResponse | null>(null);
  const [error, setError] = useState('');

  const run = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      setResult(await moderationApi.preview({ title, description, ...(category.trim() && { category: category.trim().toLowerCase() }) }));
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <details className="mod-tester">
      <summary>
        <FlaskConical size={15} aria-hidden="true" /> Test a listing against the rules
      </summary>
      <form onSubmit={run} className="mod-form__grid">
        <label className="mod-field mod-field--wide">
          <span>Title</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} placeholder="BEST BEST CHEAP PHONE BUY NOW" />
        </label>
        <label className="mod-field mod-field--wide">
          <span>Description</span>
          <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <label className="mod-field">
          <span>Category slug (optional)</span>
          <input value={category} onChange={(e) => setCategory(e.target.value)} placeholder="books" />
        </label>
        <div className="mod-form__actions">
          <button type="submit" className="btn btn--primary btn--sm" disabled={busy || title.trim().length < 2}>
            {busy && <Loader2 size={14} className="spin" aria-hidden="true" />} Run the rules
          </button>
        </div>
      </form>
      {error && (
        <p className="mod-error" role="alert">
          {error}
        </p>
      )}
      {result && (
        <div className="mod-tester__result" aria-live="polite">
          <p>
            <ModerationStatusBadge status={result.decision.status} /> Risk {result.decision.score}/100 · <CategoryChips categories={result.decision.categories} />
          </p>
          {result.decision.hits.length === 0 ? (
            <p className="mod-muted">No rule matched. (Duplicates, copied text and price checks need a real listing; the AI provider isn’t asked here.)</p>
          ) : (
            <ul className="mod-hits">
              {result.decision.hits.map((h) => (
                <li key={h.ruleId} className={`is-${h.severity}`}>
                  <div className="mod-hits__head">
                    <strong>{h.name}</strong> <code>{h.ruleId}</code> <SeverityBadge severity={h.severity} /> <span className="mod-muted">→ {ACTION_LABELS[h.appliedAction]}</span>
                  </div>
                  <p>{h.reason}</p>
                  {h.evidence && <p className="mod-evidence">{h.evidence}</p>}
                  {h.contextNote && <p className="mod-context">Softened: {h.contextNote}.</p>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </details>
  );
}

export default function RuleManager() {
  const { notify } = useShop();
  const [rules, setRules] = useState<ModerationRule[] | null>(null);
  const [error, setError] = useState('');
  const [category, setCategory] = useState<ModerationCategory | ''>('');
  const [search, setSearch] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [editing, setEditing] = useState<ModerationRule | 'new' | null>(null);
  const [deleting, setDeleting] = useState<ModerationRule | null>(null);
  const [toggling, setToggling] = useState<{ rule: ModerationRule; reason: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    moderationApi
      .rules({ includeArchived: showArchived }, controller.signal)
      .then((res) => {
        setRules(res.rules);
        setError('');
      })
      .catch((err) => {
        if (!controller.signal.aborted) setError(readApiError(err).message);
      });
    return () => controller.abort();
  }, [showArchived, version]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (rules ?? []).filter((r) => (!category || r.category === category) && (!q || r.name.toLowerCase().includes(q) || r.ruleId.toLowerCase().includes(q)));
  }, [rules, category, search]);

  const setEnabled = async (rule: ModerationRule, enabled: boolean, changeReason?: string) => {
    setBusy(true);
    try {
      const res = await moderationApi.updateRule(rule.id, { enabled, ...(changeReason && { changeReason }) });
      setRules((list) => list?.map((r) => (r.id === rule.id ? { ...res.rule, stats: r.stats } : r)) ?? null);
      notify(`${rule.ruleId} is ${enabled ? 'on' : 'off'}.`);
      setToggling(null);
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t change the rule', variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const toggle = (rule: ModerationRule) => {
    // Turning a protected rule off needs a reason.
    if (rule.protected && rule.enabled) setToggling({ rule, reason: '' });
    else void setEnabled(rule, !rule.enabled);
  };

  const remove = async () => {
    if (!deleting) return;
    setBusy(true);
    try {
      const res = await moderationApi.deleteRule(deleting.id);
      notify(res.archived ? `${deleting.ruleId} was archived: it has decided listings before, so it is kept for their history.` : `${deleting.ruleId} was deleted.`);
      setDeleting(null);
      setVersion((v) => v + 1);
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t delete the rule', variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  if (editing) {
    return (
      <RuleForm
        rule={editing === 'new' ? null : editing}
        onCancel={() => setEditing(null)}
        onSaved={(rule) => {
          notify(`${rule.ruleId} saved. New and edited listings are checked with it from now on.`);
          setEditing(null);
          setVersion((v) => v + 1);
        }}
      />
    );
  }

  return (
    <section className="mod-rules" aria-labelledby="mod-rules-title">
      <div className="mod-section-head">
        <h3 id="mod-rules-title">Moderation rules</h3>
        <button type="button" className="btn btn--primary btn--sm" onClick={() => setEditing('new')}>
          <Plus size={15} aria-hidden="true" /> New rule
        </button>
      </div>

      <RuleTester />

      <div className="mod-toolbar">
        <label className="seller-search">
          <Search size={16} aria-hidden="true" />
          <input type="search" placeholder="Search rules" aria-label="Search rules" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        <select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value as ModerationCategory | '')}>
          <option value="">All categories</option>
          {Object.entries(CATEGORY_LABELS).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </select>
        <label className="mod-check">
          <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived
        </label>
      </div>

      {error ? (
        <div className="hlp-admin-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setVersion((v) => v + 1)}>
            Try again
          </button>
        </div>
      ) : !rules ? (
        <div className="sa-skeleton sa-skeleton--table" aria-hidden="true" />
      ) : shown.length === 0 ? (
        <p className="aia-empty">No rules match.</p>
      ) : (
        <div className="aia-scroll">
          <table className="aia-table mod-table">
            <thead>
              <tr>
                <th scope="col">Rule</th>
                <th scope="col">Category</th>
                <th scope="col">Severity</th>
                <th scope="col">Action</th>
                <th scope="col" title="Last 90 days">
                  Matches
                </th>
                <th scope="col" title="Held listings a moderator approved anyway, of those decided by a moderator">
                  Overturned
                </th>
                <th scope="col">On</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const decided = (r.stats?.overturned ?? 0) + (r.stats?.upheld ?? 0);
                return (
                  <tr key={r.id} className={r.enabled ? '' : 'is-off'}>
                    <th scope="row">
                      <span className="mod-rule-name">
                        {r.name} {r.protected && <Lock size={13} aria-label="Protected policy rule" />}
                      </span>
                      <small className="mod-sub">
                        <code>{r.ruleId}</code> · {r.system ? 'built-in' : 'custom'}
                        {r.archived && ' · archived'}
                        {r.detectionType === 'keywords' && ` · ${r.keywords.length} keywords`}
                        {r.detectionType === 'pattern' && ` · ${r.patterns.length} patterns`}
                      </small>
                    </th>
                    <td>
                      <span className={`mod-chip is-${r.category}`}>{CATEGORY_LABELS[r.category]}</span>
                    </td>
                    <td>
                      <SeverityBadge severity={r.severity} />
                    </td>
                    <td>{ACTION_LABELS[r.action]}</td>
                    <td>
                      {r.stats?.hits ?? 0}
                      {r.stats?.listings ? <small className="mod-sub">{r.stats.listings} listings</small> : null}
                    </td>
                    <td>{decided ? `${r.stats?.overturned ?? 0} / ${decided} (${pct((r.stats?.overturned ?? 0) / decided, 0)})` : '—'}</td>
                    <td>
                      <label className="mod-switch">
                        <input type="checkbox" role="switch" checked={r.enabled} disabled={busy || r.archived} onChange={() => toggle(r)} aria-label={`${r.ruleId} on`} />
                        <span aria-hidden="true" />
                      </label>
                    </td>
                    <td>
                      <span className="mod-row-actions">
                        <button type="button" className="mod-icon-btn" onClick={() => setEditing(r)} aria-label={`Edit ${r.ruleId}`} title="Edit">
                          <Pencil size={14} />
                        </button>
                        {!r.system && !r.archived && (
                          <button type="button" className="mod-icon-btn is-danger" onClick={() => setDeleting(r)} aria-label={`Delete ${r.ruleId}`} title="Delete">
                            <Trash2 size={14} />
                          </button>
                        )}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleting)}
        title={`Delete ${deleting?.ruleId ?? ''}?`}
        message="If this rule has decided listings before, it is archived instead, so their history keeps pointing to it. New listings aren’t checked with it any more."
        confirmLabel="Delete rule"
        busy={busy}
        onConfirm={() => void remove()}
        onCancel={() => setDeleting(null)}
      />

      {toggling && (
        <div className="mod-overlay" onClick={(e) => e.target === e.currentTarget && !busy && setToggling(null)}>
          <form
            className="mod-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={`Turn off ${toggling.rule.ruleId}`}
            onSubmit={(e) => {
              e.preventDefault();
              void setEnabled(toggling.rule, false, toggling.reason.trim());
            }}
          >
            <header>
              <h3>Turn off {toggling.rule.name}?</h3>
            </header>
            <p className="mod-note">
              <Lock size={14} aria-hidden="true" /> This is a core marketplace policy rule. Listings it would catch will be published. Your reason is kept in the audit log.
            </p>
            <label className="mod-field">
              <span>Reason</span>
              <input autoFocus value={toggling.reason} onChange={(e) => setToggling({ ...toggling, reason: e.target.value })} maxLength={500} />
            </label>
            <footer>
              <button type="button" className="btn btn--ghost" onClick={() => setToggling(null)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn btn--danger" disabled={busy || toggling.reason.trim().length < 5}>
                Turn off
              </button>
            </footer>
          </form>
        </div>
      )}
    </section>
  );
}
