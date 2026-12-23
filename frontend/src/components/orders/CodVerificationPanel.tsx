import type { CodVerificationStatus } from '@shopsphere/shared';
import { AlertCircle, BadgeCheck, CheckCircle2, Clock3, Hourglass, Loader2, LockKeyhole, Send, ShieldCheck, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { codVerificationApi } from '../../api/codRiskApi.ts';
import { ApiError } from '../../api/client.ts';
import { useShop } from '../../context/ShopContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import OtpInput from '../auth/OtpInput.tsx';

interface CodVerificationPanelProps {
  orderId: string;
  /** The order's state as last loaded: the panel reloads its details whenever it changes. */
  state: string;
  /** The order changed (released, confirmed): load it again. */
  onChanged: () => void;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/**
 * What a customer has to do about their cash on delivery order (docs/COD_RISK.md): confirm it, or enter the code for
 * the delivery phone. Never shows a score or a risk level, only polite, actionable texts.
 */
export default function CodVerificationPanel({ orderId, state, onChanged }: CodVerificationPanelProps) {
  const { notify } = useShop();
  const [status, setStatus] = useState<CodVerificationStatus | null>(null);
  const [loadError, setLoadError] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<'send' | 'verify' | 'confirm' | null>(null);
  const [error, setError] = useState('');
  const [sentNote, setSentNote] = useState('');
  const [focusKey, setFocusKey] = useState(0);
  // Seconds left, counted down here and set again from every reply of the server.
  const [expiresIn, setExpiresIn] = useState(0);
  const [resendIn, setResendIn] = useState(0);

  const apply = useCallback((next: CodVerificationStatus) => {
    setStatus(next);
    setExpiresIn(next.phone.expiresIn);
    setResendIn(next.phone.resendIn);
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    setLoadError('');
    codVerificationApi
      .status(orderId, ctrl.signal)
      .then((res) => apply(res.verification))
      .catch((err) => {
        if (!ctrl.signal.aborted) setLoadError(readApiError(err).message);
      });
    return () => ctrl.abort();
  }, [orderId, state, apply]);

  useEffect(() => {
    if (expiresIn <= 0 && resendIn <= 0) return;
    const timer = setInterval(() => {
      setExpiresIn((s) => Math.max(0, s - 1));
      setResendIn((s) => Math.max(0, s - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [expiresIn, resendIn]);

  const fail = (err: unknown) => {
    const e = err instanceof ApiError ? err : null;
    const retryAfter = Number(e?.data.retryAfter ?? 0);
    if (retryAfter > 0) setResendIn(retryAfter);
    setError(readApiError(err).message);
    setCode('');
    setFocusKey((k) => k + 1);
    // Locked or no longer needed: the server knows the new state.
    if (e?.code === 'OTP_LOCKED' || e?.code === 'COD_VERIFICATION_NOT_REQUIRED') onChanged();
  };

  const sendCode = async () => {
    setBusy('send');
    setError('');
    try {
      const res = await codVerificationApi.sendCode(orderId);
      apply(res.verification);
      setSentNote(res.message);
      setFocusKey((k) => k + 1);
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  const verify = async (value = code) => {
    if (value.length !== (status?.phone.codeLength ?? 6) || busy) return;
    setBusy('verify');
    setError('');
    try {
      const res = await codVerificationApi.verify(orderId, value);
      apply(res.verification);
      setCode('');
      notify(res.verification.onHold ? 'Thank you, your phone number is verified. We’ll finish checking your order shortly.' : 'Thank you, your order is confirmed.', {
        title: 'Phone verified',
        variant: 'success',
      });
      onChanged();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  const confirm = async () => {
    setBusy('confirm');
    setError('');
    try {
      const res = await codVerificationApi.confirm(orderId);
      apply(res.verification);
      notify('Thank you for confirming your order.', { title: 'Order confirmed', variant: 'success' });
      onChanged();
    } catch (err) {
      fail(err);
    } finally {
      setBusy(null);
    }
  };

  if (loadError) {
    return (
      <p className="form-alert" role="alert">
        <AlertCircle size={18} aria-hidden="true" /> Couldn’t load the verification of this order: {loadError}
      </p>
    );
  }
  if (!status || status.state === 'none') return null;

  const { phone } = status;
  const alert = error && (
    <p className="form-alert" role="alert">
      <AlertCircle size={18} aria-hidden="true" /> {error}
    </p>
  );

  if (status.state === 'approved' || status.state === 'rejected') {
    const ok = status.state === 'approved';
    return (
      <section className={`cod-verify cod-verify--${status.state}`} role="status" aria-live="polite">
        {ok ? <BadgeCheck size={22} aria-hidden="true" /> : <XCircle size={22} aria-hidden="true" />}
        <div>
          <strong>{ok ? 'Order confirmed' : 'Order not confirmed'}</strong>
          <span>{status.message}</span>
        </div>
      </section>
    );
  }

  if (status.state === 'confirmation') {
    return (
      <section className="cod-verify cod-verify--confirm" aria-labelledby="cod-verify-title">
        <ShieldCheck size={22} aria-hidden="true" />
        <div>
          <strong id="cod-verify-title">{status.confirmed ? 'Thanks for confirming' : 'Please confirm your order'}</strong>
          <span>{status.message}</span>
          {alert}
          {!status.confirmed && (
            <div className="cod-verify__actions">
              <button type="button" className="btn btn--primary" onClick={confirm} disabled={Boolean(busy)}>
                {busy === 'confirm' ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <CheckCircle2 size={16} aria-hidden="true" />}
                Yes, this is my order
              </button>
            </div>
          )}
        </div>
      </section>
    );
  }

  // phone, or review (an admin decides; a verified phone helps)
  const review = status.state === 'review';
  const codeSent = expiresIn > 0;
  return (
    <section className={`cod-verify cod-verify--${review ? 'review' : 'phone'}`} aria-labelledby="cod-verify-title">
      {review ? <Hourglass size={22} aria-hidden="true" /> : <ShieldCheck size={22} aria-hidden="true" />}
      <div>
        <strong id="cod-verify-title">{review ? 'Your order is awaiting verification' : 'Verify your phone number'}</strong>
        <span>{status.message}</span>
        {phone.verified && (
          <span className="cod-verify__done">
            <BadgeCheck size={16} aria-hidden="true" /> Phone number {phone.masked} verified
          </span>
        )}
        {alert}
        {phone.canVerify && (
          <div className="cod-verify__otp">
            {review && <p className="cod-verify__hint">Verifying your phone number can help us confirm your order sooner.</p>}
            <p className="cod-verify__hint">
              {phone.channel === 'sms'
                ? `We’ll send a ${phone.codeLength}-digit code by SMS to ${phone.masked}.`
                : `We’ll send a ${phone.codeLength}-digit code for ${phone.masked} to your account’s email address.`}
            </p>
            {sentNote && codeSent && (
              <p className="cod-verify__sent" role="status">
                <Send size={14} aria-hidden="true" /> {sentNote}
              </p>
            )}
            {codeSent && (
              <form
                className="cod-verify__form"
                onSubmit={(e) => {
                  e.preventDefault();
                  verify();
                }}
                noValidate
              >
                <OtpInput
                  value={code}
                  onChange={(v) => {
                    setCode(v);
                    if (error) setError('');
                  }}
                  onComplete={(v) => verify(v)}
                  length={phone.codeLength}
                  disabled={busy === 'verify'}
                  invalid={Boolean(error)}
                  autoFocus
                  focusKey={focusKey}
                  describedBy="cod-verify-status"
                />
                <span id="cod-verify-status" className={`otp-status ${expiresIn < 60 ? 'otp-status--warn' : ''}`}>
                  <Clock3 size={15} aria-hidden="true" /> Code expires in <strong>{clock(expiresIn)}</strong> · {phone.attemptsLeft}{' '}
                  {phone.attemptsLeft === 1 ? 'try' : 'tries'} left
                </span>
                <button type="submit" className="btn btn--primary" disabled={busy === 'verify' || code.length !== phone.codeLength}>
                  {busy === 'verify' ? (
                    <>
                      <Loader2 size={16} className="spin" aria-hidden="true" /> Verifying…
                    </>
                  ) : (
                    'Verify'
                  )}
                </button>
              </form>
            )}
            <div className="cod-verify__actions">
              <button type="button" className={`btn ${codeSent ? 'btn--ghost' : 'btn--primary'}`} onClick={sendCode} disabled={Boolean(busy) || resendIn > 0}>
                {busy === 'send' ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
                {resendIn > 0 ? `Send again in ${clock(resendIn)}` : codeSent ? 'Send a new code' : 'Send code'}
              </button>
            </div>
          </div>
        )}
        {!phone.canVerify && !phone.verified && (
          <span className="cod-verify__done cod-verify__done--muted">
            <LockKeyhole size={16} aria-hidden="true" /> Our team will contact you to confirm the order.
          </span>
        )}
        {status.prepaidAvailable && <span className="cod-verify__hint">You can also pay in advance instead of cash on delivery.</span>}
      </div>
    </section>
  );
}
