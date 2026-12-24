import { AlertCircle, Eye, EyeOff, Flag, MessageCircleQuestion, Search, SearchX, ShieldCheck, Store, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { adminQuestionApi } from '../../api/questionApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import ConfirmDialog from '../../components/common/ConfirmDialog.tsx';
import Pagination from '../../components/common/Pagination.tsx';
import { REPORT_REASONS } from '../../components/questions/ProductQuestions.tsx';
import AnswerDialog from '../../components/questions/AnswerDialog.tsx';
import ManagedQuestionTable from '../../components/questions/ManagedQuestionTable.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { AdminQuestion, AdminQuestionFilter, ManagedQuestion, QuestionModerationAction } from '../../types/question.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';

const TABS: [AdminQuestionFilter, string][] = [
  ['reported', 'Reported'],
  ['unanswered', 'Unanswered'],
  ['hidden', 'Hidden'],
  ['all', 'All questions'],
];
const FILTERS = TABS.map(([value]) => value);

const ACTIONS: Record<QuestionModerationAction, { label: string; title: string; message: string; tone: 'danger' | 'primary' }> = {
  hide_question: {
    label: 'Hide question',
    title: 'Hide this question?',
    message: 'It disappears from the product page and Seller Center, with its answer. The record is kept and you can bring it back.',
    tone: 'danger',
  },
  restore_question: { label: 'Show question', title: 'Show this question again?', message: 'It appears on the product page again.', tone: 'primary' },
  hide_answer: {
    label: 'Hide answer',
    title: 'Hide this answer?',
    message: 'The question shows as unanswered again and the seller can write a new answer. The hidden answer is kept.',
    tone: 'danger',
  },
  restore_answer: { label: 'Show answer', title: 'Show this answer again?', message: 'The answer appears on the product page again.', tone: 'primary' },
  dismiss_reports: { label: 'Dismiss reports', title: 'Dismiss the reports?', message: 'Nothing changes on the product page. The reports are closed as not needing action.', tone: 'primary' },
};

const REASON_LABEL = Object.fromEntries(REPORT_REASONS.map((r) => [r.value, r.label]));

type Page = Awaited<ReturnType<typeof adminQuestionApi.list>>;

// /admin/questions: every product question (docs/PRODUCT_QA.md). Moderators hide or bring back questions and
// answers, or dismiss reports; nothing is deleted. Admins also answer questions about ShopSphere's own products.
export default function AdminQuestionsPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('status') as AdminQuestionFilter | null;
  const status: AdminQuestionFilter = raw && FILTERS.includes(raw) ? raw : 'reported';
  const search = params.get('search') ?? '';
  const question = params.get('question') ?? '';
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);

  const { notify } = useShop();
  const [text, setText] = useState(search);
  const [data, setData] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [answering, setAnswering] = useState<ManagedQuestion | null>(null);
  const [pending, setPending] = useState<{ question: AdminQuestion; action: QuestionModerationAction } | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    setError('');
    try {
      const next = await adminQuestionApi.list({ status, search, question: question || undefined, page, limit: 20 });
      if (mine === request.current) setData(next);
    } catch (err) {
      if (mine === request.current) setError(readApiError(err).message);
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [status, search, question, page]);

  useEffect(() => {
    document.title = 'Product Q&A | Admin';
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => setText(search), [search]);

  const queryFor = (changes: { status?: AdminQuestionFilter; search?: string; page?: number }) => {
    const next = { status, search, page: 1, ...changes };
    const q = new URLSearchParams();
    if (next.status !== 'reported') q.set('status', next.status);
    if (next.search) q.set('search', next.search);
    if (next.page > 1) q.set('page', String(next.page));
    return q.toString();
  };
  const go = (changes: Parameters<typeof queryFor>[0]) => setParams(queryFor(changes), { preventScrollReset: true });

  const moderate = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      const res = await adminQuestionApi.moderate(pending.question.id, { action: pending.action, ...(note.trim() && { note: note.trim() }) });
      notify(res.message, { variant: 'success' });
      setPending(null);
      load();
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const ask = (q: AdminQuestion, action: QuestionModerationAction) => {
    setNote('');
    setPending({ question: q, action });
  };

  const byId = new Map((data?.questions ?? []).map((q) => [q.id, q]));

  const moderation = (m: ManagedQuestion) => {
    const q = byId.get(m.id);
    if (!q) return null;
    return (
      <div className="qa-mod">
        <p className="qa-mod__shop">
          {q.shop === null ? (
            <>
              <ShieldCheck size={14} /> ShopSphere product: answered by the team
            </>
          ) : (
            <>
              <Store size={14} /> {q.shop}
            </>
          )}
          {q.hidden && <span className="qa-badge qa-badge--hidden">Question hidden</span>}
          {q.answerHidden && <span className="qa-badge qa-badge--hidden">Answer hidden</span>}
        </p>
        {q.reports.length > 0 && (
          <ul className="qa-mod__reports" aria-label="Open reports">
            {q.reports.map((r, i) => (
              <li key={i}>
                <Flag size={13} aria-hidden="true" />
                <span>
                  <strong>{r.target === 'answer' ? 'Answer' : 'Question'}:</strong> {REASON_LABEL[r.reason] ?? r.reason}
                  {r.note && <em> “{r.note}”</em>}
                </span>
                <time dateTime={r.createdAt}>{formatDateTime(r.createdAt)}</time>
              </li>
            ))}
          </ul>
        )}
        <div className="qa-mod__actions">
          {q.hidden ? (
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => ask(q, 'restore_question')}>
              <Eye size={14} /> Show question
            </button>
          ) : (
            <button type="button" className="btn btn--ghost btn--sm qa-danger" onClick={() => ask(q, 'hide_question')}>
              <EyeOff size={14} /> Hide question
            </button>
          )}
          {q.answer &&
            (q.answerHidden ? (
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => ask(q, 'restore_answer')}>
                <Eye size={14} /> Show answer
              </button>
            ) : (
              <button type="button" className="btn btn--ghost btn--sm qa-danger" onClick={() => ask(q, 'hide_answer')}>
                <EyeOff size={14} /> Hide answer
              </button>
            ))}
          {q.reports.length > 0 && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => ask(q, 'dismiss_reports')}>
              Dismiss reports
            </button>
          )}
        </div>
        {q.moderation.length > 0 && (
          <details className="qa-mod__history">
            <summary>Moderation history ({q.moderation.length})</summary>
            <ul>
              {q.moderation.map((h, i) => (
                <li key={i}>
                  {ACTIONS[h.action]?.label ?? h.action} · {formatDateTime(h.at)}
                  {h.note && <em> “{h.note}”</em>}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    );
  };

  const action = pending ? ACTIONS[pending.action] : null;

  return (
    <>
      <AccountPanel title="Product Q&A" description="Review reported questions and answers, and answer questions about ShopSphere’s own products. Hidden content is kept for the record.">
        <div className="seller-toolbar">
          <div className="admin-filters" role="group" aria-label="Filter questions">
            {TABS.map(([value, label]) => (
              <button key={value} type="button" aria-pressed={status === value && !question} className={status === value && !question ? 'is-active' : ''} onClick={() => go({ status: value })}>
                {label}
                <span>{data?.counts[value] ?? 0}</span>
              </button>
            ))}
          </div>
          <form
            className="seller-search"
            role="search"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              go({ search: text.trim() });
            }}
          >
            <Search size={16} aria-hidden="true" />
            <input type="search" placeholder="Question, answer or product" aria-label="Search questions" value={text} onChange={(e) => setText(e.target.value)} maxLength={80} />
            {search && (
              <button type="button" className="seller-search__clear" aria-label="Clear search" onClick={() => go({ search: '' })}>
                <X size={15} />
              </button>
            )}
          </form>
        </div>

        {question && (
          <div className="qa-focus">
            <span>Showing the question from your notification.</span>
            <Link to="/admin/questions?status=all">Show all questions</Link>
          </div>
        )}

        {error ? (
          <EmptyState
            icon={<AlertCircle size={26} />}
            title="Couldn’t load the questions"
            action={
              <button type="button" className="btn btn--ghost" onClick={load}>
                Try again
              </button>
            }
          >
            {error}
          </EmptyState>
        ) : !data ? (
          <div className="so-skeleton" aria-busy="true" aria-label="Loading questions">
            {[0, 1, 2].map((i) => (
              <span key={i} className="skeleton" />
            ))}
          </div>
        ) : data.questions.length === 0 ? (
          search || page > 1 ? (
            <EmptyState
              icon={<SearchX size={26} />}
              title="No questions here"
              action={
                <Link to="/admin/questions?status=all" className="btn btn--ghost">
                  Show all questions
                </Link>
              }
            >
              Try other words.
            </EmptyState>
          ) : (
            <EmptyState icon={<MessageCircleQuestion size={26} />} title={status === 'reported' ? 'Nothing to review' : 'No questions here'}>
              {status === 'reported' ? 'No question or answer is waiting for a moderator.' : 'Questions customers ask about products appear here.'}
            </EmptyState>
          )
        ) : (
          <>
            <ManagedQuestionTable
              questions={data.questions}
              loading={loading}
              onAnswer={setAnswering}
              canAnswer={(q) => byId.get(q.id)?.shop === null}
              extra={moderation}
              answerLabel="Answer"
            />
            <Pagination page={data.page} pages={data.pages} hrefFor={(p) => `/admin/questions?${queryFor({ page: p })}`} />
          </>
        )}
      </AccountPanel>

      <ConfirmDialog
        open={Boolean(pending)}
        title={action?.title ?? ''}
        message={action?.message ?? ''}
        confirmLabel={action?.label ?? 'Confirm'}
        tone={action?.tone ?? 'primary'}
        busy={busy}
        onConfirm={moderate}
        onCancel={() => setPending(null)}
      >
        <label className="qa-field qa-field--compact">
          <span>Note for the record (optional)</span>
          <textarea rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why, for other moderators" />
        </label>
      </ConfirmDialog>

      <AnswerDialog
        question={answering}
        save={(id, answer, edit) => (edit ? adminQuestionApi.edit(id, answer) : adminQuestionApi.answer(id, answer))}
        onSaved={(_, message) => {
          setAnswering(null);
          notify(message, { variant: 'success' });
          load();
        }}
        onClose={() => setAnswering(null)}
      />
    </>
  );
}
