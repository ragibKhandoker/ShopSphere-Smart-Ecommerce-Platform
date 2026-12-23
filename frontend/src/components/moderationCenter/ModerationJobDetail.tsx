import type { ModerationJobDetail as Detail, ModerationJobItem, ModerationJobPriority, ModerationReviewAction } from '@shopsphere/shared';
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  Bot,
  CheckCircle2,
  CirclePause,
  FileQuestion,
  Loader2,
  NotebookPen,
  PencilLine,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Square,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { moderationJobsApi } from '../../api/moderationApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { ACTION_LABELS, CATEGORY_LABELS, ModerationStatusBadge, SeverityBadge } from '../moderation/moderationUi.tsx';
import {
  AI_STATE_LABELS,
  DECISION_LABELS,
  FINDING_LABELS,
  JOB_TYPE_LABELS,
  JobStatusBadge,
  PRIORITY_LABELS,
  REVIEW_LABELS,
  RiskBadge,
  SIGNAL_LABELS,
  duration,
  usd,
  when,
} from './moderationCenterUi.tsx';

// Admin > AI Product Moderation Center > one job: the listing, the check's timeline, the unified risk and its
// breakdown, the AI review's findings, the rule hits, the listing's other checks, and every action (retry, cancel,
// re-analyze, review). Every action needs a reason, for the audit log.

type Act = { kind: 'retry' | 'cancel' | 'reanalyze' } | { kind: 'review'; action: ModerationReviewAction };

const DIALOG: Record<string, { title: string; label: string; hint: string; tone: 'primary' | 'danger' | 'ghost'; priority?: boolean }> = {
  retry: { title: 'Retry this check', label: 'Retry', hint: 'Why it should run again (kept in the audit log).', tone: 'primary', priority: true },
  cancel: { title: 'Cancel this check', label: 'Cancel the check', hint: 'A listing waiting for this check goes to admin review instead; it is never published unchecked.', tone: 'danger' },
  reanalyze: { title: 'Re-analyze the listing', label: 'Re-analyze', hint: 'The whole listing is checked again and the AI reviews it afresh (a paid call when AI is on).', tone: 'primary', priority: true },
  approve: { title: 'Approve the listing', label: 'Approve', hint: 'The seller is told it is on sale.', tone: 'primary' },
  reject: { title: 'Reject the listing', label: 'Reject', hint: 'The seller reads this reason.', tone: 'danger' },
  request_changes: { title: 'Request changes', label: 'Request changes', hint: 'Tell the seller what to change: they read this.', tone: 'primary' },
  request_evidence: { title: 'Request evidence', label: 'Request evidence', hint: 'What the seller should provide (invoice, licence, authorisation…). They read this.', tone: 'primary' },
  false_positive: { title: 'Mark as false positive', label: 'Mark & approve', hint: 'The listing is approved; the hold counts as a false positive in the rule statistics.', tone: 'primary' },
  suspend: { title: 'Suspend the listing', label: 'Suspend', hint: 'It is hidden from the shop and the seller’s edits don’t bring it back. The seller reads this reason.', tone: 'danger' },
  note: { title: 'Add an internal note', label: 'Save note', hint: 'Only admins see notes.', tone: 'ghost' },
};

const keyOf = (a: Act) => (a.kind === 'review' ? a.action : a.kind);

function ActionDialog({ act, busy, error, onSubmit, onCancel }: { act: Act; busy: boolean; error: string; onSubmit: (reason: string, priority?: ModerationJobPriority) => void; onCancel: () => void }) {
  const d = DIALOG[keyOf(act)];
  const [reason, setReason] = useState('');
  const [priority, setPriority] = useState<ModerationJobPriority>('normal');
  const titleId = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onCancel();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onCancel]);
  const tooShort = reason.trim().length < 5;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!tooShort) onSubmit(reason.trim(), d.priority ? priority : undefined);
  };
  return (
    <div className="mod-overlay" onClick={(e) => e.target === e.currentTarget && !busy && onCancel()}>
      <form className="mod-dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={submit}>
        <header>
          <h3 id={titleId}>{d.title}</h3>
          <button type="button" className="mod-icon-btn" onClick={onCancel} disabled={busy} aria-label="Close">
            <X size={16} />
          </button>
        </header>
        {d.priority && (
          <label className="mod-field">
            <span>Priority</span>
            <select value={priority} onChange={(e) => setPriority(e.target.value as ModerationJobPriority)}>
              {(['high', 'normal', 'low'] as const).map((p) => (
                <option key={p} value={p}>
                  {PRIORITY_LABELS[p]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label className="mod-field">
          <span>
            {act.kind === 'review' && act.action === 'note' ? 'Note' : 'Reason'} <em aria-hidden="true">*</em>
          </span>
          <textarea ref={box} rows={4} maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} required aria-describedby={`${titleId}-hint`} />
          <small id={`${titleId}-hint`}>
            {d.hint} At least 5 characters · {reason.length}/1000
          </small>
        </label>
        {error && (
          <p className="mod-error" role="alert">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={busy}>
            Close
          </button>
          <button type="submit" className={`btn ${d.tone === 'danger' ? 'btn--danger' : d.tone === 'ghost' ? 'btn--ghost' : 'btn--primary'}`} disabled={busy || tooShort}>
            {busy && <Loader2 size={15} className="spin" aria-hidden="true" />} {d.label}
          </button>
        </footer>
      </form>
    </div>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </>
);

const ACTIVE = new Set(['QUEUED', 'PROCESSING', 'RETRYING']);

export default function ModerationJobDetail({ jobId, onBack, onOpenJob, onChanged }: { jobId: string; onBack: () => void; onOpenJob: (jobId: string) => void; onChanged: () => void }) {
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [act, setAct] = useState<Act | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const { notify } = useShop();

  const load = useCallback(async (signal?: AbortSignal) => {
    setError('');
    try {
      const res = await moderationJobsApi.job(jobId, signal);
      setDetail(res.detail);
    } catch (err) {
      if (!signal?.aborted) setError(readApiError(err).message);
    }
  }, [jobId]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  // While the job is queued or running, follow it.
  const running = detail ? ACTIVE.has(detail.job.status) : false;
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => void load(), 4000);
    return () => clearInterval(timer);
  }, [running, load]);

  const run = async (reason: string, priority?: ModerationJobPriority) => {
    if (!act || !detail) return;
    setBusy(true);
    setActionError('');
    try {
      let message: string;
      let next: ModerationJobItem | null = null;
      if (act.kind === 'retry') ({ message, job: next } = await moderationJobsApi.retry(jobId, reason, priority));
      else if (act.kind === 'cancel') ({ message } = await moderationJobsApi.cancel(jobId, reason));
      else if (act.kind === 'reanalyze') ({ message, job: next } = await moderationJobsApi.reanalyze(detail.job.productId, reason, priority));
      else if (act.kind === 'review') ({ message } = await moderationJobsApi.review(detail.job.productId, { action: act.action, reason }));
      else return;
      notify(message, { title: 'Moderation center', variant: 'success' });
      setAct(null);
      onChanged();
      if (next && next.jobId !== jobId) onOpenJob(next.jobId);
      else await load();
    } catch (err) {
      setActionError(readApiError(err).message);
    } finally {
      setBusy(false);
    }
  };

  const job = detail?.job;
  const result = detail?.result;
  const review = result?.aiReview;
  const status = job?.moderationStatus;
  const canRetry = Boolean(job && detail?.current && (job.status === 'FAILED' || job.status === 'CANCELLED'));
  const canCancel = Boolean(job && (job.status === 'QUEUED' || job.status === 'RETRYING'));
  const listingBusy = Boolean(job && (ACTIVE.has(job.status) || detail?.otherJobs.some((o) => ACTIVE.has(o.status))));

  return (
    <section className="mod-review mc-detail" aria-labelledby="mc-detail-title">
      <div className="mod-review__top">
        <button type="button" className="btn btn--ghost btn--sm" onClick={onBack}>
          <ArrowLeft size={14} aria-hidden="true" /> Back to the jobs
        </button>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load()} disabled={!detail}>
          <RefreshCw size={14} aria-hidden="true" /> Refresh
        </button>
      </div>

      {error ? (
        <div className="hlp-admin-error" role="alert">
          <AlertCircle size={18} aria-hidden="true" />
          <span>{error}</span>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load()}>
            Try again
          </button>
        </div>
      ) : !job || !detail ? (
        <div className="sa-skeleton sa-skeleton--table" aria-hidden="true" />
      ) : (
        <>
          <div className="mod-review__head">
            <div className="mc-product">
              {job.product?.image ? <img src={job.product.image} alt="" width={56} height={56} /> : <span className="mod-listing__noimg" aria-hidden="true" />}
              <div>
                <h3 id="mc-detail-title">{job.product?.title ?? 'Deleted product'}</h3>
                <p className="pa-muted">
                  {job.seller ? `${job.seller.shopName || job.seller.name}` : 'No seller'} · {job.product?.category || '—'} · <code className="mc-code">{job.jobId}</code>
                </p>
              </div>
            </div>
            <div className="mod-review__state">
              <JobStatusBadge status={job.status} />
              <RiskBadge level={job.riskLevel} score={job.riskScore} />
              {status && <ModerationStatusBadge status={status} />}
            </div>
          </div>

          {!detail.current && <p className="mod-note">This check was of an earlier version of the listing. The seller has edited it since.</p>}
          {job.lastError && job.status !== 'COMPLETED' && (
            <p className="mod-note mc-error-note">
              <AlertCircle size={14} aria-hidden="true" /> Last error: {job.lastError}
            </p>
          )}

          <div className="mod-review__grid">
            <div className="mod-card">
              <h4>Job</h4>
              <dl className="mod-dl">
                <Row label="Type">{JOB_TYPE_LABELS[job.moderationType]}</Row>
                <Row label="Priority">{PRIORITY_LABELS[job.priority]}</Row>
                <Row label="Attempts">
                  {job.attemptsMade} of {job.maximumAttempts}
                </Row>
                <Row label="Queued">{when(job.queuedAt)}</Row>
                <Row label="Started">{when(job.startedAt)}</Row>
                <Row label="Finished">{when(job.completedAt)}</Row>
                {job.nextRetryAt && <Row label="Next try">{when(job.nextRetryAt)}</Row>}
                <Row label="Took">{duration(job.durationMs)}</Row>
                {job.cancelledReason && <Row label="Cancelled">{job.cancelledReason}</Row>}
              </dl>
              <div className="mc-actions">
                {canRetry && (
                  <button type="button" className="btn btn--primary btn--sm" onClick={() => setAct({ kind: 'retry' })}>
                    <RotateCcw size={14} aria-hidden="true" /> Retry
                  </button>
                )}
                {canCancel && (
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAct({ kind: 'cancel' })}>
                    <Square size={14} aria-hidden="true" /> Cancel
                  </button>
                )}
                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAct({ kind: 'reanalyze' })} disabled={listingBusy} title={listingBusy ? 'A check of this listing is already queued or running' : undefined}>
                  <Sparkles size={14} aria-hidden="true" /> Re-analyze
                </button>
              </div>
            </div>

            <div className="mod-card">
              <h4>Unified risk</h4>
              {result ? (
                <>
                  <div className="mc-score">
                    <RiskBadge level={result.riskLevel} score={result.overallRiskScore} />
                    <span>{DECISION_LABELS[result.finalDecision]}</span>
                  </div>
                  <ul className="mc-bars">
                    {(Object.keys(SIGNAL_LABELS) as (keyof typeof SIGNAL_LABELS)[]).map((k) => (
                      <li key={k}>
                        <span>{SIGNAL_LABELS[k]}</span>
                        <span className="pa-bars__track" aria-hidden="true">
                          <span style={{ width: `${result.breakdown[k]}%` }} />
                        </span>
                        <strong>
                          {result.breakdown[k]}
                          <small>/100</small>
                        </strong>
                      </li>
                    ))}
                  </ul>
                  {result.reviewAction && (
                    <p className="pa-muted pa-small">
                      Reviewed: {REVIEW_LABELS[result.reviewAction]} by {result.reviewedBy ?? 'an admin'} · {when(result.reviewedAt)}
                    </p>
                  )}
                </>
              ) : (
                <p className="pa-muted">{job.status === 'COMPLETED' ? 'No result recorded.' : 'The result appears when the check finishes.'}</p>
              )}
            </div>
          </div>

          {result && (
            <div className="mod-card mc-ai">
              <h4>
                <Bot size={16} aria-hidden="true" /> AI review
                <span className={`mc-ai-state is-${result.aiState}`}>{AI_STATE_LABELS[result.aiState]}</span>
              </h4>
              {review ? (
                <>
                  {review.promptInjectionDetected && (
                    <p className="mod-note mc-error-note">
                      <ShieldAlert size={14} aria-hidden="true" /> The listing text tried to give the AI instructions. Treat it as suspicious.
                    </p>
                  )}
                  <p>{review.summary || 'No summary.'}</p>
                  <dl className="mod-dl">
                    <Row label="Model’s score">
                      {review.riskScore}/100 · recommends <strong>{review.recommendedAction}</strong> · {review.isSafe ? 'considered safe' : 'considered unsafe'}
                    </Row>
                    <Row label="Category">
                      {review.categoryConsistency.consistent
                        ? 'Fits the category'
                        : `Doesn’t fit${review.categoryConsistency.suggestedCategory ? ` · try “${review.categoryConsistency.suggestedCategory}”` : ''} (${Math.round(review.categoryConsistency.confidence * 100)}%)`}
                    </Row>
                    <Row label="Brand claim">
                      {review.brandClaim.brand || '—'}
                      {review.brandClaim.authenticityConcern ? ` · authenticity concern: ${review.brandClaim.reason}` : ''}
                    </Row>
                    <Row label="Usage">
                      {result.aiUsage.cached
                        ? 'Earlier review reused (no cost)'
                        : `${result.aiUsage.model ?? '—'} · ${result.aiUsage.inputTokens.toLocaleString()} in / ${result.aiUsage.outputTokens.toLocaleString()} out · ${usd(result.aiUsage.costUsd)} · ${duration(result.aiUsage.durationMs)}`}
                    </Row>
                  </dl>
                  {review.findings.length === 0 ? (
                    <p className="pa-muted">No findings.</p>
                  ) : (
                    <ul className="mc-findings">
                      {review.findings.map((f, i) => (
                        <li key={i}>
                          <SeverityBadge severity={f.severity} />
                          <div>
                            <strong>{FINDING_LABELS[f.type]}</strong> <small className="pa-muted">· {f.field} · {Math.round(f.confidence * 100)}% sure</small>
                            <p>{f.reason}</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                  <p className="pa-muted pa-small">The AI only advises: its findings can flag a listing or send it to review, never reject or approve it alone.</p>
                </>
              ) : (
                <p className="pa-muted">
                  {result.aiState === 'failed' || result.aiState === 'refused'
                    ? `No AI review: ${result.aiError ?? 'the provider failed'}. The listing was held for an admin instead of being approved.`
                    : result.aiState === 'not_used'
                      ? 'The AI review isn’t configured (MODERATION_AI_PROVIDER). The rules, photo and price checks decided.'
                      : 'The AI review wasn’t needed for this check (nothing it reads changed, or the listing was decided by the rules).'}
                </p>
              )}
            </div>
          )}

          {result && (
            <div className="mod-card">
              <h4>What the check found</h4>
              {result.hits.length === 0 ? (
                <p className="pa-muted">Nothing: no rule matched.</p>
              ) : (
                <div className="aia-scroll">
                  <table className="aia-table mod-table">
                    <thead>
                      <tr>
                        <th scope="col">Rule</th>
                        <th scope="col">Category</th>
                        <th scope="col">Severity</th>
                        <th scope="col">Confidence</th>
                        <th scope="col">Action</th>
                        <th scope="col">Reason</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.hits.map((h, i) => (
                        <tr key={`${h.ruleId}-${i}`}>
                          <th scope="row" className="mod-nowrap">
                            {h.ruleId}
                            <small className="mod-sub">{h.source.replace('_', ' ')}</small>
                          </th>
                          <td>
                            <span className={`mod-chip is-${h.category}`}>{CATEGORY_LABELS[h.category]}</span>
                          </td>
                          <td>
                            <SeverityBadge severity={h.severity} />
                          </td>
                          <td className="mod-nowrap">{Math.round(h.confidence * 100)}%</td>
                          <td className="mod-nowrap">
                            {ACTION_LABELS[h.appliedAction]}
                            {h.contextNote && <small className="mod-sub" title={h.contextNote}>softened</small>}
                          </td>
                          <td>{h.reason}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {detail.otherJobs.length > 0 && (
            <div className="mod-card">
              <h4>Other checks of this listing</h4>
              <ul className="pa-notes">
                {detail.otherJobs.map((o) => (
                  <li key={o.jobId}>
                    <p>
                      <button type="button" className="mc-link" onClick={() => onOpenJob(o.jobId)}>
                        {JOB_TYPE_LABELS[o.moderationType]} · {when(o.queuedAt)}
                      </button>{' '}
                      <JobStatusBadge status={o.status} /> <RiskBadge level={o.riskLevel} score={o.riskScore} />
                    </p>
                    {o.lastError && o.status !== 'COMPLETED' && <small>{o.lastError}</small>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="mod-actions" role="group" aria-label="Review actions">
            <button type="button" className="btn btn--primary btn--sm" onClick={() => setAct({ kind: 'review', action: 'approve' })} disabled={busy || status === 'approved'}>
              <CheckCircle2 size={14} aria-hidden="true" /> Approve
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAct({ kind: 'review', action: 'request_changes' })} disabled={busy || status === 'changes_requested'}>
              <PencilLine size={14} aria-hidden="true" /> Request changes
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAct({ kind: 'review', action: 'request_evidence' })} disabled={busy}>
              <FileQuestion size={14} aria-hidden="true" /> Request evidence
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAct({ kind: 'review', action: 'false_positive' })} disabled={busy || status === 'approved'}>
              <XCircle size={14} aria-hidden="true" /> False positive
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => setAct({ kind: 'review', action: 'note' })} disabled={busy}>
              <NotebookPen size={14} aria-hidden="true" /> Add note
            </button>
            <button type="button" className="btn btn--ghost btn--sm mc-danger" onClick={() => setAct({ kind: 'review', action: 'suspend' })} disabled={busy || status === 'suspended'}>
              <CirclePause size={14} aria-hidden="true" /> Suspend
            </button>
            <button type="button" className="btn btn--danger btn--sm" onClick={() => setAct({ kind: 'review', action: 'reject' })} disabled={busy || status === 'rejected'}>
              <Ban size={14} aria-hidden="true" /> Reject
            </button>
          </div>
          <p className="pa-muted pa-small">Every action needs a reason and is kept in the audit log. Sellers read the reason for decisions, never notes, scores or AI findings.</p>
        </>
      )}

      {act && (
        <ActionDialog
          key={keyOf(act)}
          act={act}
          busy={busy}
          error={actionError}
          onSubmit={(reason, priority) => void run(reason, priority)}
          onCancel={() => {
            setAct(null);
            setActionError('');
          }}
        />
      )}
    </section>
  );
}
