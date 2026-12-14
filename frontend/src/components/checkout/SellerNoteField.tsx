import type { RefObject } from 'react';
import { MAX_NOTE_LENGTH } from '../../utils/checkoutDraft.ts';

interface SellerNoteFieldProps {
  value: string;
  onChange: (value: string) => void;
  error?: string;
  disabled?: boolean;
  inputRef?: RefObject<HTMLTextAreaElement | null>;
}

// "Note to Seller" at checkout. Optional; the number of characters left is read out near the end only.
export default function SellerNoteField({ value, onChange, error, disabled = false, inputRef }: SellerNoteFieldProps) {
  const left = MAX_NOTE_LENGTH - value.length;
  return (
    <div className="note-field">
      <label htmlFor="seller-note">
        Your note <span className="field__optional">(optional)</span>
      </label>
      <textarea
        ref={inputRef}
        id="seller-note"
        rows={4}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={MAX_NOTE_LENGTH}
        placeholder="Example: Please pack this product carefully and call me before delivery."
        aria-describedby={`${error ? 'seller-note-error ' : ''}seller-note-hint`}
        aria-invalid={Boolean(error)}
        disabled={disabled}
      />
      {error && (
        <p id="seller-note-error" className="field__error" role="alert">
          {error}
        </p>
      )}
      <div className="note-field__foot">
        <p id="seller-note-hint">Every seller in this order can read it. Please don’t write passwords or card details.</p>
        <span className={left <= 50 ? 'is-near' : ''}>
          {value.length}/{MAX_NOTE_LENGTH}
        </span>
      </div>
      <p className="sr-only" role="status">
        {left === 0 ? 'You have reached the maximum length.' : left <= 50 ? `${left} characters left` : ''}
      </p>
    </div>
  );
}
