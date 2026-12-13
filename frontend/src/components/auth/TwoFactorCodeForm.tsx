import { AlertCircle, ArrowRight, CheckCircle2, Clock3, Inbox, Loader2, LockKeyhole, RefreshCw, ShieldCheck } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { ApiError } from '../../api/client.ts';
import { twoFactorApi } from '../../api/twoFactorApi.ts';
import useNow from '../../hooks/useNow.ts';
import type { TwoFactorCode } from '../../types/account.ts';
import { clock } from '../../utils/otpDisplay.ts';
import { twoFactorCode } from '../../utils/pendingTwoFactor.ts';
import OtpInput from './OtpInput.tsx';

const OFFLINE = 'Can’t reach the server. Check your connection and try again.';

type Notice = { tone: 'error' | 'success'; text: string } | null;
/** Why the code can't be entered right now. `gone`: the password has to be entered again. */
type Block = 'expired' | 'locked' | 'gone' | null;

interface TwoFactorCodeFormProps {
  /** The code that was emailed. */
  sent: TwoFactorCode;
  /** A new code was sent, or the server gave another waiting time. */
  onSentChange: (sent: TwoFactorCode) => void;
  /** Checks the code. Throws what the API answered; after success this form is expected to go away. */
  onSubmit: (code: string) => Promise<void>;
  submitLabel: string;
  /** The way back to the password, offered when this challenge is over. */
  onRestart: () => void;
  restartLabel: string;
}

// The six boxes of two-step sign-in with the countdown, the new-code button and every error the API can
// give. Used to finish signing in and to turn two-step sign-in on.
export default function TwoFactorCodeForm({ sent, onSentChange, onSubmit, submitLabel, onRestart, restartLabel }: TwoFactorCodeFormProps) {
  const [answeredAt, setAnsweredAt] = useState(0);
  // The clock ticks once a second; right after an answer it would still be a moment behind.
  const now = Math.max(useNow(), answeredAt);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'verify' | 'resend' | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [block, setBlock] = useState<Block>(null);
  const [attemptsLeft, setAttemptsLeft] = useState<number | null>(null);
  const [shake, setShake] = useState(0);
  const [focusKey, setFocusKey] = useState(0);

  const expiresMs = sent.expiresAt - now;
  const resendMs = sent.resendAt - now;
  const expired = block === 'expired' || expiresMs <= 0;
  const canType = busy === null && !expired && block === null;
  const refocus = () => setFocusKey((n) => n + 1);

  const submit = async (value: string) => {
    if (!canType || value.length !== sent.codeLength) return;
    setBusy('verify');
    setNotice(null);
    try {
      await onSubmit(value);
    } catch (err) {
      const e = err instanceof ApiError ? err : null;
      setBusy(null);
      setCode('');
      setNotice({ tone: 'error', text: e?.message ?? OFFLINE });
      if (e?.code === 'OTP_INVALID') {
        setAttemptsLeft(e.data.attemptsLeft ?? null);
        setShake((n) => n + 1);
        refocus();
      } else if (e?.code === 'OTP_LOCKED') {
        setBlock('locked');
        setShake((n) => n + 1);
      } else if (e?.code === 'OTP_EXPIRED') {
        setBlock('expired');
      } else if (e?.code === 'SESSION_INVALID' || e?.code === 'OTP_USED' || e?.code === 'ACCOUNT_DISABLED') {
        setBlock('gone');
      } else {
        refocus();
      }
    }
  };

  const onFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (code.length === sent.codeLength) return submit(code);
    setNotice({ tone: 'error', text: `Enter all ${sent.codeLength} digits of the code.` });
    refocus();
  };

  const resend = async () => {
    if (busy || resendMs > 0) return;
    setBusy('resend');
    setNotice(null);
    try {
      const { message, data } = await twoFactorApi.resend(sent.challengeToken);
      setAnsweredAt(Date.now());
      onSentChange(twoFactorCode(data.challenge));
      setCode('');
      setBlock(null);
      setAttemptsLeft(null);
      setNotice({ tone: 'success', text: message ?? 'A new code is on its way.' });
      refocus();
    } catch (err) {
      const e = err instanceof ApiError ? err : null;
      const retryAfter = e?.data.retryAfter ?? 0;
      // Trust the server's wait time over ours.
      if (retryAfter > 0) onSentChange({ ...sent, resendAt: Date.now() + retryAfter * 1000 });
      if (e?.code === 'SESSION_INVALID') setBlock('gone');
      // The old code was already replaced when the email failed.
      if (e?.code === 'EMAIL_SEND_FAILED') setBlock('expired');
      setNotice({ tone: 'error', text: e?.message ?? OFFLINE });
    } finally {
      setBusy(null);
    }
  };

  const alert = notice && (
    <div className={`form-alert ${notice.tone === 'success' ? 'form-alert--success' : ''}`} role={notice.tone === 'error' ? 'alert' : 'status'}>
      {notice.tone === 'success' ? <CheckCircle2 size={18} aria-hidden="true" /> : <AlertCircle size={18} aria-hidden="true" />}
      <span>{notice.text}</span>
    </div>
  );

  if (block === 'gone') {
    return (
      <div className="two-factor-code">
        {alert}
        <button type="button" className="btn btn--primary btn--block" onClick={onRestart}>
          {restartLabel} <ArrowRight size={17} aria-hidden="true" />
        </button>
      </div>
    );
  }

  return (
    <form className="two-factor-code" onSubmit={onFormSubmit} noValidate>
      {alert}
      <div key={shake} className={shake ? 'verify-form__shake' : undefined}>
        <OtpInput
          value={code}
          onChange={(v) => {
            setCode(v);
            if (notice?.tone === 'error' && canType) setNotice(null);
          }}
          onComplete={submit}
          length={sent.codeLength}
          disabled={!canType}
          invalid={notice?.tone === 'error'}
          autoFocus
          focusKey={focusKey}
          describedBy="two-factor-status"
        />
      </div>

      <div id="two-factor-status" className="two-factor-code__status">
        {block === 'locked' ? (
          <span className="otp-status otp-status--error">
            <LockKeyhole size={15} aria-hidden="true" /> Code locked after too many tries. Request a new one.
          </span>
        ) : expired ? (
          <span className="otp-status otp-status--error">
            <Clock3 size={15} aria-hidden="true" /> This code no longer works. Request a new one.
          </span>
        ) : (
          <span className={`otp-status ${expiresMs < 60_000 ? 'otp-status--warn' : ''}`}>
            <Clock3 size={15} aria-hidden="true" /> Code expires in <strong>{clock(expiresMs)}</strong>
            {attemptsLeft !== null && ` · ${attemptsLeft} ${attemptsLeft === 1 ? 'try' : 'tries'} left`}
          </span>
        )}
      </div>

      <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={!canType || code.length !== sent.codeLength}>
        {busy === 'verify' ? (
          <>
            <Loader2 size={18} className="spin" /> Verifying…
          </>
        ) : (
          submitLabel
        )}
      </button>

      <div className="verify-resend">
        <span>Didn’t get the code?</span>
        <button type="button" className="verify-resend__btn" onClick={resend} disabled={busy !== null || resendMs > 0}>
          {busy === 'resend' ? <Loader2 size={15} className="spin" /> : <RefreshCw size={15} aria-hidden="true" />}
          {busy === 'resend' ? 'Sending…' : resendMs > 0 ? `Resend code in ${clock(resendMs)}` : 'Resend code'}
        </button>
      </div>

      <ul className="verify-tips">
        <li>
          <Inbox size={15} aria-hidden="true" /> Can’t find it? Check your Spam or Promotions folder.
        </li>
        <li>
          <ShieldCheck size={15} aria-hidden="true" /> ShopSphere staff will never ask you for this code.
        </li>
      </ul>
    </form>
  );
}
