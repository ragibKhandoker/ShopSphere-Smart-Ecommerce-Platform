import { Pencil, Reply, ThumbsUp } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { ManagedQuestion } from '../../types/question.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';

/** The question list of Seller Center and of the admin page: a table on wide screens, cards on phones. */
export default function ManagedQuestionTable({
  questions,
  loading,
  onAnswer,
  canAnswer = () => true,
  extra,
  answerLabel = 'Your answer',
}: {
  questions: ManagedQuestion[];
  loading: boolean;
  onAnswer: (q: ManagedQuestion) => void;
  canAnswer?: (q: ManagedQuestion) => boolean;
  /** More under a question (admin: reports and moderation). */
  extra?: (q: ManagedQuestion) => ReactNode;
  answerLabel?: string;
}) {
  return (
    <ul className={`qa-table ${loading ? 'is-loading' : ''}`} aria-busy={loading}>
      {questions.map((q) => {
        const answered = q.status === 'answered' && q.answer && !q.answerHidden;
        return (
          <li key={q.id} className={`qa-row ${q.hidden ? 'qa-row--hidden' : ''}`}>
            <div className="qa-row__product">
              {q.product.image ? <img src={q.product.image} alt="" loading="lazy" /> : <span className="qa-row__noimg" aria-hidden="true" />}
              <div>
                {q.product.id ? (
                  <Link to={`/product/${q.product.id}#questions`} target="_blank" rel="noreferrer">
                    {q.product.title}
                  </Link>
                ) : (
                  <span>{q.product.title}</span>
                )}
                <small>
                  {q.customer.name} · {formatDateTime(q.createdAt)}
                </small>
              </div>
              <span className={`qa-badge ${answered ? 'qa-badge--answered' : 'qa-badge--pending'}`}>{answered ? 'Answered' : 'Unanswered'}</span>
            </div>
            <p className="qa-row__question">{q.question}</p>
            {q.answer && (
              <div className={`qa-row__answer ${q.answerHidden ? 'qa-row__answer--hidden' : ''}`}>
                <strong>
                  {q.answerHidden ? `${answerLabel} (hidden by a moderator)` : answerLabel}
                  {q.answer.edited && !q.answerHidden && <em> · edited {q.answer.updatedAt ? formatDateTime(q.answer.updatedAt) : ''}</em>}
                </strong>
                <p>{q.answer.text}</p>
              </div>
            )}
            {extra?.(q)}
            <div className="qa-row__foot">
              <span className="qa-row__helpful" title="Shoppers who found it helpful">
                <ThumbsUp size={14} /> {q.helpful}
              </span>
              {canAnswer(q) && !q.hidden && (
                <button type="button" className={`btn btn--sm ${answered ? 'btn--ghost' : 'btn--primary'}`} onClick={() => onAnswer(q)}>
                  {answered ? (
                    <>
                      <Pencil size={14} /> Edit answer
                    </>
                  ) : (
                    <>
                      <Reply size={14} /> Answer
                    </>
                  )}
                </button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
