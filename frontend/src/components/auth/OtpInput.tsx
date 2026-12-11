import { useEffect, useRef, type ClipboardEvent, type KeyboardEvent } from 'react';

interface OtpInputProps {
  /** The digits typed so far (0 to `length` characters). */
  value: string;
  onChange: (value: string) => void;
  /** Called once all boxes are filled (typing the last digit or pasting the whole code). */
  onComplete?: (value: string) => void;
  length?: number;
  disabled?: boolean;
  invalid?: boolean;
  autoFocus?: boolean;
  /** Bump to move focus back to the first box (e.g. after a wrong code). */
  focusKey?: number;
  describedBy?: string;
}

// One box per digit. Typing moves to the next box, Backspace goes back, arrows move,
// and pasting (or the phone's "from Messages / Mail" suggestion) fills every box at once.
export default function OtpInput({
  value,
  onChange,
  onComplete,
  length = 6,
  disabled,
  invalid,
  autoFocus,
  focusKey = 0,
  describedBy,
}: OtpInputProps) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  // The newest value, updated the moment a key is handled. Fast typing or autofill can fire
  // the next key before React re-renders, and reading the `value` prop then would drop digits.
  const latest = useRef(value);
  latest.current = value;
  const digits = Array.from({ length }, (_, i) => value[i] ?? '');

  const emit = (next: string) => {
    latest.current = next;
    onChange(next);
  };

  const focusBox = (i: number) => {
    const box = refs.current[Math.max(0, Math.min(length - 1, i))];
    box?.focus();
    box?.select();
  };

  useEffect(() => {
    if (autoFocus || focusKey) focusBox(Math.min(value.length, length - 1));
    // Only on mount and when asked to refocus.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusKey]);

  const commit = (next: string, focusIndex: number) => {
    const clean = next.replace(/\D/g, '').slice(0, length);
    emit(clean);
    if (clean.length === length) {
      refs.current[length - 1]?.blur();
      onComplete?.(clean);
    } else {
      focusBox(focusIndex);
    }
  };

  // Writes typed digits starting at box i. Several digits at once = autofill / paste.
  const fillFrom = (i: number, typed: string) => {
    const incoming = typed.replace(/\D/g, '');
    if (!incoming) return;
    if (incoming.length >= length) return commit(incoming, length - 1);
    const chars = Array.from({ length }, (_, k) => latest.current[k] ?? '');
    incoming.split('').forEach((d, k) => {
      if (i + k < length) chars[i + k] = d;
    });
    // Keep only the unbroken run from the first box, so the value never has holes.
    const firstGap = chars.indexOf('');
    const next = (firstGap === -1 ? chars : chars.slice(0, firstGap)).join('');
    commit(next, Math.min(i + incoming.length, length - 1));
  };

  const onKeyDown = (i: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    const current = latest.current;
    if (e.key === 'Backspace') {
      e.preventDefault();
      if (current[i]) {
        // Clear this box and everything after it (no gaps).
        emit(current.slice(0, i));
        focusBox(i);
      } else if (i > 0) {
        emit(current.slice(0, i - 1));
        focusBox(i - 1);
      }
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      focusBox(i - 1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      focusBox(Math.min(i + 1, current.length));
    } else if (e.key === 'Delete') {
      e.preventDefault();
      emit(current.slice(0, i));
    }
  };

  const onPaste = (i: number) => (e: ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    fillFrom(i, e.clipboardData.getData('text'));
  };

  return (
    <div className={`otp ${invalid ? 'otp--invalid' : ''}`} role="group" aria-label={`${length}-digit verification code`}>
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          className={`otp__box ${d ? 'is-filled' : ''}`}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          // Lets phones offer the code straight from the email / SMS.
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          maxLength={i === 0 ? length : 1}
          value={d}
          disabled={disabled}
          aria-label={`Digit ${i + 1} of ${length}`}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          // Boxes after the first empty one can't be typed into directly.
          onFocus={(e) => {
            if (i > latest.current.length) focusBox(latest.current.length);
            else e.currentTarget.select();
          }}
          onChange={(e) => fillFrom(i, e.target.value.slice(-length))}
          onKeyDown={onKeyDown(i)}
          onPaste={onPaste(i)}
        />
      ))}
    </div>
  );
}
