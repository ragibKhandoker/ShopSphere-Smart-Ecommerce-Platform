import { useState } from 'react';
import type { AnswerInput } from '../../types/cancellation.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';

const MAX = 500;

interface AnswerRequestDialogProps {
  /** null keeps it closed. Give it a new `key` each time it opens. */
  decision: AnswerInput['decision'] | null;
  orderNumber: string;
  errors: Record<string, string | undefined>;
  busy: boolean;
  onConfirm: (input: AnswerInput) => void;
  onCancel: () => void;
}

/** Yes or no to a customer who asked to cancel. No needs a word of explanation. */
export default function AnswerRequestDialog({ decision, orderNumber, errors, busy, onConfirm, onCancel }: AnswerRequestDialogProps) {
  const [answer, setAnswer] = useState('');
  const accept = decision === 'accept';
  return (
    <ConfirmDialog
      open={Boolean(decision)}
      tone={accept ? 'danger' : 'primary'}
      title={accept ? 'Cancel these items?' : 'Decline the request?'}
      message={
        accept
          ? `The items of order #${orderNumber} are cancelled and go back in stock. The customer gets an email. This can’t be undone.`
          : `Order #${orderNumber} goes on as usual. The customer can’t ask again, and is emailed your answer.`
      }
      confirmLabel={accept ? 'Accept and cancel' : 'Decline request'}
      cancelLabel="Back"
      busy={busy}
      confirmDisabled={!accept && !answer.trim()}
      onConfirm={() => decision && onConfirm({ decision, ...(answer.trim() && { answer: answer.trim() }) })}
      onCancel={onCancel}
    >
      <div className="so-dialog">
        <label className="pf-field">
          <span className="pf-field__label">{accept ? 'Message' : 'Why isn’t it possible?'} {accept && <span className="field__optional">(optional)</span>}</span>
          <textarea rows={3} maxLength={MAX} value={answer} disabled={busy} aria-invalid={Boolean(errors.answer)} onChange={(e) => setAnswer(e.target.value)} />
          <span className="pf-field__hint">The customer sees this.</span>
          {errors.answer && (
            <span className="field__error" role="alert">
              {errors.answer}
            </span>
          )}
        </label>
      </div>
    </ConfirmDialog>
  );
}
