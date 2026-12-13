import { AlertCircle, Loader2, Lock, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client.ts';
import { twoFactorApi } from '../../api/twoFactorApi.ts';
import type { TwoFactorCode, User } from '../../types/account.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { twoFactorCode } from '../../utils/pendingTwoFactor.ts';
import FormField from '../auth/FormField.jsx';
import TwoFactorCodeForm from '../auth/TwoFactorCodeForm.tsx';

interface TwoFactorDialogProps {
  action: 'enable' | 'disable';
  email: string;
  /** The server has saved the change. */
  onChanged: (user: User) => void;
  /** Another device or tab already made the change: the page is out of date. */
  onStale: () => void;
  onClose: () => void;
}

// Turning two-step sign-in on (password, then the emailed code) or off (password). Open for as long as it
// is mounted.
export default function TwoFactorDialog({ action, email, onChanged, onStale, onClose }: TwoFactorDialogProps) {
  const enabling = action === 'enable';
  const ref = useRef<HTMLDialogElement>(null);
  const [password, setPassword] = useState('');
  const [fieldError, setFieldError] = useState('');
  const [alert, setAlert] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<TwoFactorCode | null>(null);

  // A layout effect, so it closes before it leaves the page and focus goes back to the switch.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setAlert('');
    if (!password) return setFieldError('Current password is required');
    setBusy(true);
    try {
      if (enabling) {
        setSent(twoFactorCode((await twoFactorApi.enable(password)).data.challenge));
        setPassword('');
      } else {
        onChanged((await twoFactorApi.disable(password)).user);
      }
    } catch (err) {
      const reason = err instanceof ApiError ? err.code : undefined;
      if (reason === 'TWO_FACTOR_ALREADY_ENABLED' || reason === 'TWO_FACTOR_NOT_ENABLED') return onStale();
      const { message, fields } = readApiError(err);
      setFieldError(fields.currentPassword ?? '');
      setAlert(fields.currentPassword ? '' : message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <dialog
      ref={ref}
      className="confirm-dialog setup-dialog"
      aria-labelledby="two-factor-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
    >
      <header className="setup-dialog__head">
        <div>
          <h2 id="two-factor-dialog-title">
            {sent ? 'Enter the code from your email' : enabling ? 'Turn on two-step sign-in?' : 'Turn off two-step sign-in?'}
          </h2>
          <p>
            {sent ? (
              <>
                We sent a {sent.codeLength}-digit code to <strong>{email}</strong>. Two-step sign-in turns on once you enter it.
              </>
            ) : enabling ? (
              <>
                Every time you sign in, we’ll send a code to <strong>{email}</strong>. Make sure you can open that inbox.
              </>
            ) : (
              'Your password alone will be enough to sign in. Your account will be less protected.'
            )}
          </p>
        </div>
        <button type="button" className="setup-dialog__close" onClick={onClose} disabled={busy} aria-label="Close">
          <X size={20} />
        </button>
      </header>

      <div className="setup-dialog__body">
        {sent ? (
          <TwoFactorCodeForm
            sent={sent}
            onSentChange={setSent}
            onSubmit={async (code) => onChanged((await twoFactorApi.confirm({ challengeToken: sent.challengeToken, code })).user)}
            submitLabel="Turn on two-step sign-in"
            onRestart={() => setSent(null)}
            restartLabel="Enter your password again"
          />
        ) : (
          <form className="two-factor-password" onSubmit={onSubmit} noValidate>
            <FormField
              label="Confirm your current password"
              name="currentPassword"
              type="password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setFieldError('');
              }}
              error={fieldError}
              icon={Lock}
              autoComplete="current-password"
              maxLength={128}
              disabled={busy}
              autoFocus
            />
            {alert && (
              <p className="form-alert" role="alert">
                <AlertCircle size={18} aria-hidden="true" /> {alert}
              </p>
            )}
            <div className="confirm-dialog__actions">
              <button type="button" className="btn btn--ghost" onClick={onClose} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className={`btn ${enabling ? 'btn--primary' : 'btn--danger'}`} disabled={busy}>
                {busy && <Loader2 size={16} className="spin" />}
                {enabling ? (busy ? 'Sending code…' : 'Send code') : busy ? 'Turning off…' : 'Turn off'}
              </button>
            </div>
          </form>
        )}
      </div>
    </dialog>
  );
}
