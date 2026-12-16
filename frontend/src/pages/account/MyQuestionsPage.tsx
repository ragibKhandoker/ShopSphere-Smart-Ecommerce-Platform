import { AlertCircle, BadgeCheck, EyeOff, MessageCircleQuestion, ShieldCheck, ThumbsUp } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router-dom';
import { questionApi } from '../../api/questionApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import Pagination from '../../components/common/Pagination.tsx';
import { useAuth } from '../../context/AuthContext.jsx';
import type { MyQuestion } from '../../types/question.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';

type Page = Awaited<ReturnType<typeof questionApi.mine>>;

// /account/questions: the questions the signed-in customer asked about products, with the sellers' answers
// (docs/PRODUCT_QA.md). A question a moderator took down is still listed here, marked.
export default function MyQuestionsPage() {
  const { user } = useAuth() as { user: { role?: string } | null };
  // Sellers answer questions; they don't ask them.
  if (user?.role === 'seller') return <Navigate to="/seller/questions" replace />;
  return <CustomerQuestions />;
}

function CustomerQuestions() {
  const [params] = useSearchParams();
  const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1);
  const [data, setData] = useState<Page | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(() => {
    setError('');
    questionApi
      .mine({ page, limit: 10 })
      .then(setData)
      .catch((err) => setError(readApiError(err).message));
  }, [page]);

  useEffect(() => {
    document.title = 'My questions | ShopSphere';
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  return (
    <AccountPanel title="My questions" description="Questions you asked about products. You’re notified when a seller answers.">
      {error ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load your questions"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !data ? (
        <div className="so-skeleton" aria-busy="true" aria-label="Loading your questions">
          {[0, 1, 2].map((i) => (
            <span key={i} className="skeleton" />
          ))}
        </div>
      ) : data.questions.length === 0 ? (
        <EmptyState
          icon={<MessageCircleQuestion size={26} />}
          title="No questions yet"
          action={
            <Link to="/shop" className="btn btn--primary">
              Browse products
            </Link>
          }
        >
          Not sure about a product? Ask the seller from the “Questions &amp; Answers” section of its page.
        </EmptyState>
      ) : (
        <>
          <ul className="qa-mine">
            {data.questions.map((q) => (
              <MyQuestionCard key={q.id} q={q} />
            ))}
          </ul>
          <Pagination page={data.page} pages={data.pages} hrefFor={(p) => `/account/questions${p > 1 ? `?page=${p}` : ''}`} />
        </>
      )}
    </AccountPanel>
  );
}

function MyQuestionCard({ q }: { q: MyQuestion }) {
  return (
    <li className={`qa-row ${q.hidden ? 'qa-row--hidden' : ''}`}>
      <div className="qa-row__product">
        {q.product.image ? <img src={q.product.image} alt="" loading="lazy" /> : <span className="qa-row__noimg" aria-hidden="true" />}
        <div>
          {q.product.id ? <Link to={`/product/${q.product.id}#questions`}>{q.product.title}</Link> : <span>{q.product.title}</span>}
          <small>
            Asked {formatDateTime(q.createdAt)}
            {!q.product.id && ' · no longer on sale'}
          </small>
        </div>
        {q.hidden ? (
          <span className="qa-badge qa-badge--hidden">
            <EyeOff size={12} /> Removed
          </span>
        ) : (
          <span className={`qa-badge ${q.status === 'answered' ? 'qa-badge--answered' : 'qa-badge--pending'}`}>{q.status === 'answered' ? 'Answered' : 'Awaiting answer'}</span>
        )}
      </div>
      <p className="qa-row__question">{q.question}</p>
      {q.hidden && <p className="qa-row__notice">A moderator removed this question because it didn’t follow the marketplace rules. Only you can see it.</p>}
      {q.answer && (
        <div className="qa-row__answer">
          <strong>
            {q.answer.by}
            {q.answer.official ? (
              <span className="qa-verified">
                <ShieldCheck size={13} /> Official store
              </span>
            ) : (
              q.answer.verified && (
                <span className="qa-verified">
                  <BadgeCheck size={13} /> Verified seller
                </span>
              )
            )}
            <em>
              {' '}
              · {formatDateTime(q.answer.answeredAt)}
              {q.answer.edited && ' · edited'}
            </em>
          </strong>
          <p>{q.answer.text}</p>
        </div>
      )}
      <div className="qa-row__foot">
        <span className="qa-row__helpful" title="Shoppers who found it helpful">
          <ThumbsUp size={14} /> {q.helpful}
        </span>
      </div>
    </li>
  );
}
