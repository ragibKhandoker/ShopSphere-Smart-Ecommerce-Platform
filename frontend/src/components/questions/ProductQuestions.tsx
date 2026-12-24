import { BadgeCheck, Flag, Loader2, MessageCircleQuestion, RefreshCw, Search, ShieldCheck, ThumbsUp, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { questionApi } from '../../api/questionApi.ts';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { PublicQuestion, QuestionReportReason, QuestionReportTarget, QuestionSort } from '../../types/question.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatDate } from '../../utils/orderStatus.ts';
import { timeAgo } from '../../utils/relativeTime.ts';
import QaDialog, { QaTextField } from './QaDialog.tsx';

// Product page: "Questions & Answers" (docs/PRODUCT_QA.md). Everyone reads; signed-in customers ask, vote
// answers helpful and report bad content. The list is paged on the server ("Load more").

const PAGE_SIZE = 5;
export const QUESTION_MIN = 10;
export const QUESTION_MAX = 1000;

const SORTS: { value: QuestionSort; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'answered', label: 'Answered first' },
  { value: 'unanswered', label: 'Unanswered first' },
];

export const REPORT_REASONS: { value: QuestionReportReason; label: string }[] = [
  { value: 'spam', label: 'Spam or advertising' },
  { value: 'offensive', label: 'Offensive or abusive' },
  { value: 'irrelevant', label: 'Not about this product' },
  { value: 'misleading', label: 'Misleading or wrong' },
  { value: 'other', label: 'Something else' },
];

interface Counts {
  all: number;
  answered: number;
  pending: number;
}

interface Props {
  productId: string;
  productTitle: string;
}

interface AuthUser {
  id?: string;
  _id?: string;
  role?: string;
}

export default function ProductQuestions({ productId, productTitle }: Props) {
  const { user, initializing } = useAuth() as { user: AuthUser | null; initializing: boolean };
  const { notify } = useShop();
  const navigate = useNavigate();
  const location = useLocation();
  const sectionRef = useRef<HTMLElement>(null);

  const [sort, setSort] = useState<QuestionSort>('newest');
  const [search, setSearch] = useState('');
  const [typed, setTyped] = useState('');
  const [questions, setQuestions] = useState<PublicQuestion[]>([]);
  const [counts, setCounts] = useState<Counts>({ all: 0, answered: 0, pending: 0 });
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  const [asking, setAsking] = useState(false);
  const [reporting, setReporting] = useState<PublicQuestion | null>(null);
  const [voting, setVoting] = useState<string | null>(null);

  const isCustomer = user?.role === 'customer';
  const userId = user?.id ?? user?._id;

  // The first page again whenever the product, sort, search or account changes.
  const viewer = initializing ? null : (userId ?? 'guest');
  useEffect(() => {
    if (!viewer) return undefined;
    let alive = true;
    setLoading(true);
    setError('');
    questionApi
      .forProduct(productId, { sort, search: search || undefined, page: 1, limit: PAGE_SIZE })
      .then((res) => {
        if (!alive) return;
        setQuestions(res.questions);
        setCounts(res.counts);
        setTotal(res.total);
        setPage(res.page);
        setPages(res.pages);
      })
      .catch((err) => {
        if (alive) setError(readApiError(err).message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [productId, sort, search, viewer, reload]);

  // Searches a moment after typing stops.
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(typed.trim()), 350);
    return () => window.clearTimeout(timer);
  }, [typed]);

  // Links to #questions (e.g. from the "answered" notification) scroll here once it has loaded.
  useEffect(() => {
    if (location.hash === '#questions' && !loading) {
      sectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [location.hash, loading]);

  const loadMore = async () => {
    setLoadingMore(true);
    try {
      const res = await questionApi.forProduct(productId, { sort, search: search || undefined, page: page + 1, limit: PAGE_SIZE });
      setQuestions((list) => [...list, ...res.questions.filter((q) => !list.some((l) => l.id === q.id))]);
      setPage(res.page);
      setPages(res.pages);
      setTotal(res.total);
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
    } finally {
      setLoadingMore(false);
    }
  };

  const signIn = () => navigate('/login', { state: { from: { ...location, hash: '#questions' } } });

  const onAsk = () => {
    if (!user) return signIn();
    setAsking(true);
  };

  const onAsked = (question: PublicQuestion) => {
    setAsking(false);
    notify('The seller will be notified. We’ll let you know when it’s answered.', { title: 'Question sent', variant: 'success' });
    setSort('newest');
    setTyped('');
    setSearch('');
    setQuestions((list) => [question, ...list.filter((q) => q.id !== question.id)]);
    setCounts((c) => ({ ...c, all: c.all + 1, pending: c.pending + 1 }));
    setTotal((t) => t + 1);
  };

  const toggleHelpful = async (q: PublicQuestion) => {
    if (!user) return signIn();
    setVoting(q.id);
    try {
      const res = await questionApi.toggleHelpful(q.id);
      setQuestions((list) => list.map((item) => (item.id === q.id ? { ...item, helpful: res.helpful, votedByMe: res.votedByMe } : item)));
    } catch (err) {
      notify(readApiError(err).message, { variant: 'error' });
    } finally {
      setVoting(null);
    }
  };

  const onReport = (q: PublicQuestion) => {
    if (!user) return signIn();
    setReporting(q);
  };

  const clearSearch = () => {
    setTyped('');
    setSearch('');
  };

  // Sellers answer (Seller Center), admins moderate: only customers ask.
  const askHint = !user || isCustomer ? null : user.role === 'seller' ? 'Sellers answer questions from Seller Center.' : 'Only customer accounts can ask questions.';

  const searching = Boolean(search);
  const hasMore = page < pages;

  return (
    <section className="qa" id="questions" ref={sectionRef} aria-labelledby="qa-title">
      <div className="qa__head">
        <div>
          <h2 id="qa-title">
            Questions &amp; Answers {counts.all > 0 && <span className="qa__count">({counts.all.toLocaleString('en-IN')})</span>}
          </h2>
          <p className="qa__sub">
            {counts.all > 0
              ? `${counts.answered.toLocaleString('en-IN')} answered · ${counts.pending.toLocaleString('en-IN')} waiting for the seller`
              : 'Have a question about this product? Ask the seller.'}
          </p>
        </div>
        <div className="qa__ask">
          <button type="button" className="btn btn--primary" onClick={onAsk} disabled={Boolean(askHint)}>
            <MessageCircleQuestion size={17} /> Ask a question
          </button>
          {askHint && <small>{askHint}</small>}
          {!user && !initializing && <small>Sign in to ask the seller</small>}
        </div>
      </div>

      {(counts.all > 0 || searching) && (
        <div className="qa__toolbar">
          <form className="qa__search" role="search" onSubmit={(e: FormEvent) => (e.preventDefault(), setSearch(typed.trim()))}>
            <Search size={16} aria-hidden="true" />
            <input
              type="search"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder="Search questions and answers"
              aria-label="Search questions and answers"
              maxLength={80}
            />
            {typed && (
              <button type="button" onClick={clearSearch} aria-label="Clear search">
                <X size={15} />
              </button>
            )}
          </form>
          <label className="qa__sort">
            <span>Sort by</span>
            <select value={sort} onChange={(e) => setSort(e.target.value as QuestionSort)}>
              {SORTS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {loading ? (
        <ul className="qa__list" aria-busy="true" aria-label="Loading questions">
          {[0, 1, 2].map((i) => (
            <li key={i} className="qa-card qa-card--skeleton">
              <span className="skeleton qa-skel" style={{ width: '70%' }} />
              <span className="skeleton qa-skel" style={{ width: '35%' }} />
              <span className="skeleton qa-skel" style={{ width: '90%' }} />
            </li>
          ))}
        </ul>
      ) : error ? (
        <div className="qa__state qa__state--error" role="alert">
          <p>{error}</p>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setReload((n) => n + 1)}>
            <RefreshCw size={15} /> Try again
          </button>
        </div>
      ) : questions.length === 0 ? (
        <div className="qa__state">
          <span className="qa__state-icon" aria-hidden="true">
            <MessageCircleQuestion size={26} />
          </span>
          {searching ? (
            <>
              <h3>No questions match “{search}”</h3>
              <p>Try other words, or ask the seller yourself.</p>
              <button type="button" className="btn btn--ghost btn--sm" onClick={clearSearch}>
                Clear search
              </button>
            </>
          ) : (
            <>
              <h3>No questions yet</h3>
              <p>Be the first to ask about this product. Answers from the seller appear here for everyone.</p>
            </>
          )}
        </div>
      ) : (
        <>
          {searching && (
            <p className="qa__results" aria-live="polite">
              {total.toLocaleString('en-IN')} {total === 1 ? 'question matches' : 'questions match'} “{search}”
            </p>
          )}
          <ul className="qa__list">
            {questions.map((q) => (
              <QuestionCard key={q.id} q={q} voting={voting === q.id} onHelpful={() => toggleHelpful(q)} onReport={() => onReport(q)} />
            ))}
          </ul>
          {hasMore && (
            <div className="qa__more">
              <button type="button" className="btn btn--ghost" onClick={loadMore} disabled={loadingMore}>
                {loadingMore && <Loader2 size={16} className="spin" />}
                Load more questions
              </button>
              <small>
                Showing {questions.length} of {total.toLocaleString('en-IN')}
              </small>
            </div>
          )}
        </>
      )}

      <AskDialog open={asking} productId={productId} productTitle={productTitle} onClose={() => setAsking(false)} onAsked={onAsked} />
      <ReportDialog
        question={reporting}
        onClose={() => setReporting(null)}
        onReported={(message) => {
          setReporting(null);
          notify(message, { title: 'Report sent', variant: 'success' });
        }}
      />
    </section>
  );
}

function QuestionCard({ q, voting, onHelpful, onReport }: { q: PublicQuestion; voting: boolean; onHelpful: () => void; onReport: () => void }) {
  return (
    <li className="qa-card">
      <div className="qa-card__row">
        <span className="qa-card__mark qa-card__mark--q" aria-hidden="true">
          Q
        </span>
        <div className="qa-card__body">
          <p className="qa-card__question">{q.question}</p>
          <p className="qa-card__meta">
            <span>{q.mine ? 'You' : q.askedBy}</span>
            <span aria-hidden="true">·</span>
            <time dateTime={q.createdAt} title={formatDate(q.createdAt)}>
              {timeAgo(q.createdAt)}
            </time>
            <span className={`qa-badge ${q.status === 'answered' ? 'qa-badge--answered' : 'qa-badge--pending'}`}>
              {q.status === 'answered' ? 'Answered' : 'Awaiting answer'}
            </span>
          </p>
        </div>
      </div>

      {q.answer ? (
        <div className="qa-card__row qa-card__answer">
          <span className="qa-card__mark qa-card__mark--a" aria-hidden="true">
            A
          </span>
          <div className="qa-card__body">
            <p className="qa-card__text">{q.answer.text}</p>
            <p className="qa-card__meta">
              <span className="qa-card__by">{q.answer.by}</span>
              {q.answer.official ? (
                <span className="qa-verified" title="Answered by the ShopSphere team">
                  <ShieldCheck size={13} /> Official store
                </span>
              ) : (
                q.answer.verified && (
                  <span className="qa-verified" title="An approved ShopSphere seller">
                    <BadgeCheck size={13} /> Verified seller
                  </span>
                )
              )}
              <span aria-hidden="true">·</span>
              <time dateTime={q.answer.answeredAt} title={formatDate(q.answer.answeredAt)}>
                {timeAgo(q.answer.answeredAt)}
              </time>
              {q.answer.edited && <span className="qa-card__edited" title={q.answer.updatedAt ? `Edited ${formatDate(q.answer.updatedAt)}` : undefined}>(edited)</span>}
            </p>
          </div>
        </div>
      ) : (
        <p className="qa-card__waiting">The seller hasn’t answered yet.</p>
      )}

      <div className="qa-card__actions">
        <button type="button" className={`qa-action ${q.votedByMe ? 'qa-action--on' : ''}`} onClick={onHelpful} disabled={voting} aria-pressed={q.votedByMe}>
          <ThumbsUp size={15} /> Helpful{q.helpful > 0 && <span className="qa-action__count">{q.helpful.toLocaleString('en-IN')}</span>}
        </button>
        {!q.mine && (
          <button type="button" className="qa-action" onClick={onReport}>
            <Flag size={14} /> Report
          </button>
        )}
      </div>
    </li>
  );
}

function AskDialog({
  open,
  productId,
  productTitle,
  onClose,
  onAsked,
}: {
  open: boolean;
  productId: string;
  productTitle: string;
  onClose: () => void;
  onAsked: (q: PublicQuestion) => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fieldError, setFieldError] = useState('');

  useEffect(() => {
    if (open) {
      setError('');
      setFieldError('');
    }
  }, [open]);

  const length = text.trim().length;
  const valid = length >= QUESTION_MIN && length <= QUESTION_MAX;

  const submit = useCallback(async () => {
    setBusy(true);
    setError('');
    setFieldError('');
    try {
      const res = await questionApi.ask(productId, text);
      setText('');
      onAsked(res.question);
    } catch (err) {
      const { message, fields } = readApiError(err);
      if (fields.question) setFieldError(fields.question);
      else setError(message);
    } finally {
      setBusy(false);
    }
  }, [productId, text, onAsked]);

  return (
    <QaDialog
      open={open}
      title="Ask a question"
      subtitle={<span className="qa-dialog__product">About: {productTitle}</span>}
      submitLabel="Send question"
      busy={busy}
      submitDisabled={!valid}
      error={error}
      onSubmit={submit}
      onClose={onClose}
    >
      <QaTextField
        label="Your question"
        value={text}
        onChange={(v) => {
          setText(v);
          setFieldError('');
        }}
        min={QUESTION_MIN}
        max={QUESTION_MAX}
        placeholder="e.g. Does it come with a charger in the box?"
        hint="Your question and the seller’s answer are public. Your first name and initial are shown."
        error={fieldError}
        autoFocus
      />
      <ul className="qa-dialog__tips">
        <li>Ask about the product: features, size, compatibility, what’s in the box.</li>
        <li>Don’t share phone numbers, addresses or order details.</li>
      </ul>
    </QaDialog>
  );
}

function ReportDialog({ question, onClose, onReported }: { question: PublicQuestion | null; onClose: () => void; onReported: (message: string) => void }) {
  const [target, setTarget] = useState<QuestionReportTarget>('question');
  const [reason, setReason] = useState<QuestionReportReason | ''>('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (question) {
      setTarget('question');
      setReason('');
      setNote('');
      setError('');
    }
  }, [question]);

  const submit = async () => {
    if (!question || !reason) return;
    setBusy(true);
    setError('');
    try {
      const res = await questionApi.report(question.id, { target, reason, ...(note.trim() && { note: note.trim() }) });
      onReported(res.message);
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <QaDialog
      open={Boolean(question)}
      title="Report content"
      subtitle="Tell us what’s wrong. Our team reviews every report."
      submitLabel="Send report"
      busy={busy}
      submitDisabled={!reason}
      error={error}
      onSubmit={submit}
      onClose={onClose}
    >
      {question?.answer && (
        <fieldset className="qa-choice">
          <legend>What are you reporting?</legend>
          <div className="qa-choice__row">
            {(['question', 'answer'] as const).map((t) => (
              <label key={t} className={`qa-chip ${target === t ? 'qa-chip--on' : ''}`}>
                <input type="radio" name="qa-target" value={t} checked={target === t} onChange={() => setTarget(t)} />
                {t === 'question' ? 'The question' : 'The answer'}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <fieldset className="qa-choice">
        <legend>Reason</legend>
        <div className="qa-choice__list">
          {REPORT_REASONS.map((r) => (
            <label key={r.value} className={`qa-radio ${reason === r.value ? 'qa-radio--on' : ''}`}>
              <input type="radio" name="qa-reason" value={r.value} checked={reason === r.value} onChange={() => setReason(r.value)} />
              {r.label}
            </label>
          ))}
        </div>
      </fieldset>
      <QaTextField label="Details (optional)" value={note} onChange={setNote} min={0} max={500} rows={3} hint="Anything that helps us review it." />
    </QaDialog>
  );
}
