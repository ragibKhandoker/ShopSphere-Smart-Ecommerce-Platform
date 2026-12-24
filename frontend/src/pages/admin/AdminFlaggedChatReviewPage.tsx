import type { ChatFlagDetails } from '@shopsphere/shared';
import { ArrowLeft, ArrowUpRight, CheckCircle2, Download, Eye, EyeOff, Lock, RotateCcw, UserPlus, XCircle, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '../../api/client.ts';
import { flaggedChatApi } from '../../api/flaggedChatApi.ts';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import FlagActionDialog, { type FlagAction } from '../../components/flaggedChats/FlagActionDialog.tsx';
import FlagAuditLog from '../../components/flaggedChats/FlagAuditLog.tsx';
import FlagConversation from '../../components/flaggedChats/FlagConversation.tsx';
import { Busy, FlagStatusBadge, LoadError, NoAccess, SeverityBadge, Skeleton } from '../../components/flaggedChats/flagUi.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { CATEGORY_LABELS, SOURCE_LABELS, TEAM_LABELS } from '../../utils/flaggedChats.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';

// /admin/flagged-chats/:flagId (docs/FLAGGED_CHATS.md): the review of one flag. What is shown follows `flag.can`, which the
// server works out for this admin; the server checks again whatever is asked.

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div>
    <dt>{label}</dt>
    <dd>{children}</dd>
  </div>
);

function Notes({ flag, onChanged }: { flag: ChatFlagDetails; onChanged: (flag: ChatFlagDetails) => void }) {
  const { notify } = useShop();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const add = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      onChanged((await flaggedChatApi.addNote(flag.id, text.trim())).flag);
      setText('');
      notify('Note added', { variant: 'success' });
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="aia-section" aria-labelledby="fc-notes">
      <h3 id="fc-notes">
        <Lock size={16} aria-hidden="true" /> Internal notes
      </h3>
      <p className="mod-muted">Only admins who may read this conversation see these. A note can’t be changed or deleted later.</p>
      {flag.can.work && (
        <form className="hlp-field fc-note-form" onSubmit={add}>
          <textarea rows={3} maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a note" aria-label="New internal note" />
          <button type="submit" className="btn btn--ghost btn--sm" disabled={busy || text.trim().length < 2}>
            <Busy when={busy} /> Add note
          </button>
        </form>
      )}
      {flag.notes.length ? (
        <ul className="pa-notes">
          {flag.notes.map((n) => (
            <li key={n.id}>
              <p>{n.text}</p>
              <small>
                {n.author?.name ?? 'Former admin'}, {formatDateTime(n.at)}
              </small>
            </li>
          ))}
        </ul>
      ) : (
        <p className="aia-empty">No notes yet.</p>
      )}
    </section>
  );
}

/** What happened to the flag, newest first. */
function History({ flag }: { flag: ChatFlagDetails }) {
  const events: { at: string; text: string; note?: string }[] = [
    { at: flag.createdAt, text: 'Flagged by the system' },
    ...(flag.reviewStartedAt ? [{ at: flag.reviewStartedAt, text: `Review started by ${flag.reviewStartedBy?.name ?? 'a former admin'}` }] : []),
    ...flag.assignments.map((a) => ({
      at: a.at as string,
      text: a.assignedTo ? `Assigned to ${a.assignedTo.name} by ${a.assignedBy?.name ?? 'a former admin'}` : `Assignment removed by ${a.assignedBy?.name ?? 'a former admin'}`,
      note: a.reason,
    })),
    ...flag.escalations.map((e) => ({ at: e.at as string, text: `Escalated to ${TEAM_LABELS[e.team].toLowerCase()} by ${e.by?.name ?? 'a former admin'}`, note: e.reason })),
    ...(flag.closedAt ? [{ at: flag.closedAt, text: `${flag.status === 'dismissed' ? 'Dismissed' : 'Resolved'} by ${flag.closedBy?.name ?? 'a former admin'}`, note: flag.closingNote }] : []),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <section className="aia-section" aria-labelledby="fc-history">
      <h3 id="fc-history">History</h3>
      <ol className="fc-history">
        {events.map((e, i) => (
          <li key={i}>
            <strong>{e.text}</strong>
            {e.note && <p>{e.note}</p>}
            <time dateTime={e.at}>{formatDateTime(e.at)}</time>
          </li>
        ))}
      </ol>
    </section>
  );
}

export default function AdminFlaggedChatReviewPage() {
  const { flagId = '' } = useParams();
  const navigate = useNavigate();
  const [flag, setFlag] = useState<ChatFlagDetails | null>(null);
  const [problem, setProblem] = useState<{ status: number; message: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [action, setAction] = useState<FlagAction | null>(null);
  const [showLog, setShowLog] = useState(false);

  useEffect(() => {
    document.title = `${flag?.reference ?? 'Flagged conversation'} | ShopSphere Admin`;
  }, [flag?.reference]);

  useEffect(() => {
    const controller = new AbortController();
    setProblem(null);
    flaggedChatApi
      .get(flagId, controller.signal)
      .then((r) => setFlag(r.flag))
      .catch((err) => !controller.signal.aborted && setProblem({ status: err instanceof ApiError ? err.status : 0, message: readApiError(err).message }));
    return () => controller.abort();
  }, [flagId, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const back = (
    <Link
      to="/admin/flagged-chats"
      className="btn btn--ghost btn--sm"
      onClick={(e) => {
        // Back to the list with its filters, when that is where they came from.
        if (window.history.state?.idx > 0) {
          e.preventDefault();
          navigate(-1);
        }
      }}
    >
      <ArrowLeft size={15} aria-hidden="true" /> Back
    </Link>
  );

  if (problem || !flag) {
    return (
      <AccountPanel title="Flagged conversation" action={back}>
        {!problem ? <Skeleton /> : problem.status === 403 ? <NoAccess>{problem.message === 'You don’t have access to this' ? 'This flag belongs to another team.' : undefined}</NoAccess> : <LoadError message={problem.message} onRetry={problem.status === 404 ? undefined : reload} />}
      </AccountPanel>
    );
  }

  const { can } = flag;
  const open = !flag.closedAt;
  const actions: [FlagAction, string, LucideIcon, boolean, string][] = [
    ['review', 'Start review', Eye, can.work && (flag.status === 'new' || flag.status === 'escalated'), 'btn--primary'],
    ['assign', 'Assign', UserPlus, can.assign, 'btn--ghost'],
    ['escalate', 'Escalate', ArrowUpRight, can.work, 'btn--ghost'],
    ['resolve', 'Resolve', CheckCircle2, can.close, 'btn--ghost'],
    ['dismiss', 'Dismiss', XCircle, can.close, 'btn--ghost'],
    ['reopen', 'Open again', RotateCcw, can.reopen, 'btn--primary'],
    ['export', 'Export', Download, can.export, 'btn--ghost'],
  ];
  const shown = actions.filter(([, , , allowed]) => allowed);

  return (
    <AccountPanel title={flag.reference} description={flag.reason} action={back}>
      <div className="pa fc">
        <div className="fc-head">
          <div className="fc-head__badges">
            <SeverityBadge severity={flag.severity} />
            <FlagStatusBadge status={flag.status} />
            <span className="fc-badge">{CATEGORY_LABELS[flag.category]}</span>
            {flag.dueAt && <span className={flag.overdue ? 'fc-late' : 'mod-muted'}>{flag.overdue ? `Overdue since ${formatDateTime(flag.dueAt)}` : `Review by ${formatDateTime(flag.dueAt)}`}</span>}
          </div>
          {shown.length > 0 && (
            <div className="fc-actions" role="group" aria-label="Actions">
              {shown.map(([key, label, Icon, , tone]) => (
                <button key={key} type="button" className={`btn btn--sm ${tone}`} onClick={() => setAction(key)}>
                  <Icon size={15} aria-hidden="true" /> {label}
                </button>
              ))}
            </div>
          )}
        </div>

        {flag.closingNote && (
          <p className="pa-quote">
            <strong>{flag.status === 'dismissed' ? 'Dismissed: ' : 'Resolved: '}</strong>
            {flag.closingNote}
          </p>
        )}

        <div className="fc-layout">
          <section className="aia-section fc-layout__main" aria-labelledby="fc-conversation">
            <h3 id="fc-conversation">Conversation</h3>
            {can.read ? (
              <FlagConversation key={flag.id} flag={flag} />
            ) : (
              <div className="mod-empty">
                <EyeOff size={26} aria-hidden="true" />
                <strong>You can’t read this conversation</strong>
                <p>{open ? 'Support admins see it only when a super admin assigns the flag to them.' : 'This flag is closed.'}</p>
              </div>
            )}
          </section>

          <aside className="fc-layout__side">
            <section className="aia-section" aria-labelledby="fc-facts">
              <h3 id="fc-facts">Details</h3>
              <dl className="fc-facts">
                <Fact label="Customer">
                  {flag.customer ? (
                    <>
                      {can.read ? <Link to={`/admin/users/${flag.customer.id}`}>{flag.customer.name || 'No name'}</Link> : flag.customer.name || 'No name'}
                      <small>{flag.customer.email}</small>
                      <small className="fc-id">{flag.customer.id}</small>
                    </>
                  ) : (
                    'Guest or deleted account'
                  )}
                </Fact>
                <Fact label="Conversation">
                  <span className="fc-id">{flag.conversationId}</span>
                  <small>
                    {flag.conversation.available
                      ? `${flag.conversation.messageCount} messages${flag.conversation.startedAt ? `, started ${formatDateTime(flag.conversation.startedAt)}` : ''}`
                      : 'Deleted or expired. The flagged messages were kept.'}
                  </small>
                </Fact>
                <Fact label="Assigned to">{flag.assignedTo?.name ?? 'Nobody'}</Fact>
                <Fact label="Teams">{flag.teams.map((t) => TEAM_LABELS[t]).join(', ')}</Fact>
                <Fact label="Flagged">{formatDateTime(flag.createdAt)}</Fact>
                <Fact label="Assistant model">{flag.conversation.assistantModel}</Fact>
              </dl>
            </section>

            <section className="aia-section" aria-labelledby="fc-found">
              <h3 id="fc-found">What was found</h3>
              <ul className="fc-found">
                {flag.detections.map((d) => (
                  <li key={`${d.messageId}:${d.ruleId}`}>
                    <SeverityBadge severity={d.severity} />
                    <span>
                      {d.reason}
                      <small>
                        {SOURCE_LABELS[d.source]} · {d.ruleId} · score {d.score} · {formatDateTime(d.at)}
                      </small>
                    </span>
                  </li>
                ))}
              </ul>
            </section>

            {can.read && <Notes flag={flag} onChanged={setFlag} />}
            <History flag={flag} />
          </aside>
        </div>

        {can.audit && (
          <section className="aia-section" aria-labelledby="fc-log">
            <h3 id="fc-log">Who accessed this flag</h3>
            {showLog ? (
              <FlagAuditLog flagId={flag.id} />
            ) : (
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowLog(true)}>
                Show the access log
              </button>
            )}
          </section>
        )}
      </div>
      {action && <FlagActionDialog key={action} action={action} flag={flag} onClose={() => setAction(null)} onChanged={setFlag} onStale={reload} />}
    </AccountPanel>
  );
}
