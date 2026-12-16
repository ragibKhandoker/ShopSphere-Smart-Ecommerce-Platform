import { useEffect, useState } from 'react';
import type { ManagedQuestion } from '../../types/question.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';
import QaDialog, { QaTextField } from './QaDialog.tsx';

export const ANSWER_MIN = 5;
export const ANSWER_MAX = 2000;

interface Props {
  /** The question being answered, or null when closed. */
  question: ManagedQuestion | null;
  /** Sends the answer: a new one, or the edited one when the question has an answer already. */
  save: (questionId: string, answer: string, edit: boolean) => Promise<{ message: string; question: ManagedQuestion }>;
  onSaved: (question: ManagedQuestion, message: string) => void;
  onClose: () => void;
}

// Answer a customer's question, or change the answer (Seller Center, and admins for ShopSphere's own products).
// The answer is public on the product page; the customer is notified the first time.
export default function AnswerDialog({ question, save, onSaved, onClose }: Props) {
  const editing = Boolean(question?.answer && !question.answerHidden);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [fieldError, setFieldError] = useState('');

  useEffect(() => {
    if (question) {
      setText(question.answer && !question.answerHidden ? question.answer.text : '');
      setError('');
      setFieldError('');
    }
  }, [question]);

  const length = text.trim().length;
  const valid = length >= ANSWER_MIN && length <= ANSWER_MAX && !(editing && text.trim() === question?.answer?.text);

  const submit = async () => {
    if (!question) return;
    setBusy(true);
    setError('');
    setFieldError('');
    try {
      const res = await save(question.id, text, editing);
      onSaved(res.question, res.message);
    } catch (err) {
      const { message, fields } = readApiError(err);
      if (fields.answer) setFieldError(fields.answer);
      else setError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <QaDialog
      open={Boolean(question)}
      title={editing ? 'Edit your answer' : 'Answer the question'}
      subtitle={question && <span className="qa-dialog__product">{question.product.title}</span>}
      submitLabel={editing ? 'Save changes' : 'Publish answer'}
      busy={busy}
      submitDisabled={!valid}
      error={error}
      onSubmit={submit}
      onClose={onClose}
    >
      {question && (
        <blockquote className="qa-dialog__question">
          <p>{question.question}</p>
          <footer>
            {question.customer.name} · {formatDateTime(question.createdAt)}
          </footer>
        </blockquote>
      )}
      {question?.answerHidden && (
        <p className="qa-dialog__note">A moderator hid your earlier answer. Write a new one that follows the marketplace rules.</p>
      )}
      <QaTextField
        label="Your answer"
        value={text}
        onChange={(v) => {
          setText(v);
          setFieldError('');
        }}
        min={ANSWER_MIN}
        max={ANSWER_MAX}
        rows={6}
        placeholder="Answer clearly and honestly. Shoppers read it before they buy."
        hint={editing ? 'The answer will show as edited. Earlier versions are kept.' : 'Public on the product page. The customer is notified.'}
        error={fieldError}
        autoFocus
      />
    </QaDialog>
  );
}
