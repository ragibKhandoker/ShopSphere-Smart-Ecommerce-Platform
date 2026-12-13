import { AlertCircle, Clock3, Loader2, RefreshCw, Send } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { accountApi } from '../../api/accountApi.ts';
import { ApiError } from '../../api/client.ts';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import useNow from '../../hooks/useNow.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { clock } from '../../utils/otpDisplay.ts';
import OtpInput from '../auth/OtpInput.tsx';

interface EmailVerifyFormProps {
  onVerified: () => void;
  /** The address is wrong: edit it instead. */
  onChangeEmail: () => void;
}

// Confirms the account's email address: sends a 6-digit code to it, then checks the code.
export default function EmailVerifyForm({ onVerified, onChangeEmail }: EmailVerifyFormProps) {
  const { user, updateUser } = useAuth();
  const { notify } = useShop();
  // Times are epoch ms on this browser's clock.
  const [sent, setSent] = useState<{ length: number; expiresAt: number } | null>(null);
  const [resendAt, setResendAt] = useState(0);
  const [answeredAt, setAnsweredAt] = useState(0);
  // The clock ticks once a second; right after an answer it would still be a moment behind.
  const now = Math.max(useNow(), answeredAt);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'send' | 'verify' | null>(null);
  const [error, setError] = useState('');
  /** The server refuses this code for good (expired, or too many wrong tries). */
  const [dead, setDead] = useState(false);
  const [focusKey, setFocusKey] = useState(0);

  if (!user) return null;

  const expired = dead || (sent !== null && sent.expiresAt <= now);
  const canEnter = sent !== null && !expired;
  const waitMs = resendAt - now;

  const send = async () => {
    setBusy('send');
    setError('');
    try {
      const { verification: v } = await accountApi.sendEmailCode();
      const at = Date.now();
      setAnsweredAt(at);
      setSent({ length: v.codeLength, expiresAt: at + v.expiresIn * 1000 });
      setResendAt(at + v.resendIn * 1000);
      setCode('');
      setDead(false);
      setFocusKey((n) => n + 1);
    } catch (err) {
      const retryAfter = err instanceof ApiError ? (err.data.retryAfter ?? 0) : 0;
      if (retryAfter > 0) setResendAt(Date.now() + retryAfter * 1000);
      setError(readApiError(err).message);
    } finally {
      setBusy(null);
    }
  };

  const verify = async (value: string) => {
    if (busy || !sent || value.length !== sent.length) return;
    setBusy('verify');
    setError('');
    try {
      const res = await accountApi.verifyEmailCode(value);
      updateUser(res.user);
      notify(`${res.user.email} is confirmed.`, { title: 'Email verified' });
      onVerified();
    } catch (err) {
      const reason = err instanceof ApiError ? err.code : undefined;
      if (reason === 'OTP_LOCKED' || reason === 'OTP_EXPIRED') setDead(true);
      setError(readApiError(err).message);
      setCode('');
      setFocusKey((n) => n + 1);
      setBusy(null);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    verify(code);
  };

  return (
    <form className="email-verify" onSubmit={onSubmit} noValidate>
      <p>
        {sent ? 'Enter the code we sent to ' : 'We’ll send a 6-digit code to '}
        <strong>{user.email}</strong>.{' '}
        <button type="button" className="acc-link" onClick={onChangeEmail} disabled={busy !== null}>
          Wrong address?
        </button>
      </p>

      {sent && (
        <>
          <OtpInput
            value={code}
            onChange={setCode}
            onComplete={verify}
            length={sent.length}
            disabled={busy !== null || expired}
            invalid={Boolean(error)}
            autoFocus
            focusKey={focusKey}
            describedBy="email-verify-status"
          />
          <p id="email-verify-status" className={`otp-status ${expired ? 'otp-status--error' : ''}`}>
            <Clock3 size={15} aria-hidden="true" />
            {expired ? (
              'This code no longer works. Send a new one.'
            ) : (
              <span>
                Code expires in <strong>{clock(sent.expiresAt - now)}</strong>
              </span>
            )}
          </p>
        </>
      )}

      {error && (
        <p className="form-alert" role="alert">
          <AlertCircle size={18} /> {error}
        </p>
      )}

      {canEnter && (
        <button type="submit" className="btn btn--primary btn--block" disabled={busy !== null || code.length !== sent.length}>
          {busy === 'verify' && <Loader2 size={16} className="spin" />} Verify email
        </button>
      )}
      <button
        type="button"
        className={`btn btn--block ${canEnter ? 'btn--ghost' : 'btn--primary'}`}
        onClick={send}
        disabled={busy !== null || waitMs > 0}
      >
        {busy === 'send' ? (
          <Loader2 size={16} className="spin" />
        ) : sent ? (
          <RefreshCw size={16} aria-hidden="true" />
        ) : (
          <Send size={16} aria-hidden="true" />
        )}
        {waitMs > 0 ? `Send a new code in ${clock(waitMs)}` : sent ? 'Send a new code' : 'Send code'}
      </button>
    </form>
  );
}
