import { AlertCircle, CheckCircle2, Clock, MessageCircleQuestion, MessagesSquare, Search, SearchX, Sparkles, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { sellerQuestionApi } from '../../api/questionApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import Pagination from '../../components/common/Pagination.tsx';
import AnswerDialog from '../../components/questions/AnswerDialog.tsx';
import ManagedQuestionTable from '../../components/questions/ManagedQuestionTable.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { ManagedQuestion, QuestionStats, SellerQuestionFilter } from '../../types/question.ts';
import { readApiError } from '../../utils/accountValidation.ts';

const TABS: [SellerQuestionFilter, string, keyof QuestionStats][] = [
  ['all', 'All', 'total'],
  ['unanswered', 'Unanswered', 'unanswered'],
  ['answered', 'Answered', 'answered'],
  ['recent', 'Recent', 'recent'],
];
const FILTERS = TABS.map(([value]) => value);

type Page = Awaited<ReturnType<typeof sellerQuestionApi.list>>;

// /seller/questions: customers' questions about the seller's products (docs/PRODUCT_QA.md). Answers are public
// on the product page. Filters live in the URL, so a notification's link (?question=) opens that question.
export default function SellerQuestions() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('status') as SellerQuestionFilter | null;
  const status: SellerQuestionFilter = raw && FILTERS.includes(raw) ? raw : 'all';
  const product = params.get('product') ?? '';
  const search = params.get('search') ?? '';
  const sort = params.get('sort') === 'oldest' ? 'oldest' : 'newest';
  const question = params.get('question') ?? '';
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);

  const { notify } = useShop();
  const [text, setText] = useState(search);
  const [data, setData] = useState<Page | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [answering, setAnswering] = useState<ManagedQuestion | null>(null);
  const request = useRef(0);
  const opened = useRef('');

  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    setError('');
    try {
      const next = await sellerQuestionApi.list({ status, product: product || undefined, search, sort, question: question || undefined, page, limit: 10 });
      if (mine === request.current) setData(next);
    } catch (err) {
      if (mine === request.current) setError(readApiError(err).message);
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [status, product, search, sort, question, page]);

  useEffect(() => {
    document.title = 'Product questions | Seller Center';
  }, []);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => setText(search), [search]);

  // From a notification: open the answer box for that question once, if it still waits for an answer.
  useEffect(() => {
    const target = data?.questions[0];
    if (question && target && target.id === question && opened.current !== question) {
      opened.current = question;
      if (target.status === 'pending') setAnswering(target);
    }
  }, [data, question]);

  const queryFor = (changes: { status?: SellerQuestionFilter; product?: string; search?: string; sort?: string; page?: number }) => {
    const next = { status, product, search, sort, page: 1, ...changes };
    const q = new URLSearchParams();
    if (next.status !== 'all') q.set('status', next.status);
    if (next.product) q.set('product', next.product);
    if (next.search) q.set('search', next.search);
    if (next.sort !== 'newest') q.set('sort', next.sort);
    if (next.page > 1) q.set('page', String(next.page));
    return q.toString();
  };
  const go = (changes: Parameters<typeof queryFor>[0]) => setParams(queryFor(changes), { preventScrollReset: true });

  const onSaved = (saved: ManagedQuestion, message: string) => {
    setAnswering(null);
    notify(message, { variant: 'success' });
    setData((d) => d && { ...d, questions: d.questions.map((q) => (q.id === saved.id ? saved : q)) });
    load();
  };

  const stats = data?.stats;
  const filtered = Boolean(search || product || status !== 'all' || page > 1 || question);

  return (
    <>
      <div className="acc-stats qa-stats" aria-busy={!stats}>
        {[
          { label: 'Total questions', value: stats?.total, note: 'About your products', icon: MessagesSquare, tone: 'primary', tab: 'all' as const },
          { label: 'Unanswered', value: stats?.unanswered, note: 'Waiting for you', icon: Clock, tone: 'danger', tab: 'unanswered' as const },
          { label: 'Answered', value: stats?.answered, note: 'Public on product pages', icon: CheckCircle2, tone: 'success', tab: 'answered' as const },
          { label: 'New', value: stats?.recent, note: 'In the last 7 days', icon: Sparkles, tone: 'accent', tab: 'recent' as const },
        ].map(({ label, value, note, icon: Icon, tone, tab }) => (
          <button key={label} type="button" className={`acc-stat ${status === tab ? 'is-active' : ''}`} onClick={() => go({ status: tab })}>
            <span className={`acc-stat__icon acc-stat__icon--${tone}`} aria-hidden="true">
              <Icon size={20} />
            </span>
            <span className="acc-stat__text">
              <span className="acc-stat__label">{label}</span>
              <strong>{value === undefined ? '–' : value.toLocaleString('en-IN')}</strong>
              <small>{note}</small>
            </span>
          </button>
        ))}
      </div>

      <AccountPanel title="Product questions" description="Answer what shoppers ask about your products. Answers appear on the product page for everyone.">
        <div className="seller-toolbar qa-toolbar">
          <div className="admin-filters" role="group" aria-label="Filter questions">
            {TABS.map(([value, label, key]) => (
              <button key={value} type="button" aria-pressed={status === value} className={status === value ? 'is-active' : ''} onClick={() => go({ status: value })}>
                {label}
                <span>{stats?.[key] ?? 0}</span>
              </button>
            ))}
          </div>
          <div className="qa-toolbar__row">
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
            <select className="qa-select" aria-label="Product" value={product} onChange={(e) => go({ product: e.target.value })}>
              <option value="">All products</option>
              {data?.products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
            <select className="qa-select" aria-label="Sort" value={sort} onChange={(e) => go({ sort: e.target.value })}>
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </select>
          </div>
        </div>

        {question && (
          <div className="qa-focus">
            <span>Showing the question from your notification.</span>
            <Link to="/seller/questions">Show all questions</Link>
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
          filtered ? (
            <EmptyState
              icon={<SearchX size={26} />}
              title="No questions here"
              action={
                <Link to="/seller/questions" className="btn btn--ghost">
                  Show all questions
                </Link>
              }
            >
              {search ? 'Try other words or another product.' : status === 'unanswered' ? 'You’ve answered every question. Nice work!' : 'Nothing matches these filters.'}
            </EmptyState>
          ) : (
            <EmptyState icon={<MessageCircleQuestion size={26} />} title="No questions yet">
              When shoppers ask about your products, their questions appear here and you’re notified.
            </EmptyState>
          )
        ) : (
          <>
            <ManagedQuestionTable questions={data.questions} loading={loading} onAnswer={setAnswering} />
            <Pagination page={data.page} pages={data.pages} hrefFor={(p) => `/seller/questions?${queryFor({ page: p })}`} />
          </>
        )}
      </AccountPanel>

      <AnswerDialog
        question={answering}
        save={(id, answer, edit) => (edit ? sellerQuestionApi.edit(id, answer) : sellerQuestionApi.answer(id, answer))}
        onSaved={onSaved}
        onClose={() => setAnswering(null)}
      />
    </>
  );
}
