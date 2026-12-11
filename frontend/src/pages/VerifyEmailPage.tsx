import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Clock3,
  Inbox,
  Loader2,
  LockKeyhole,
  MailCheck,
  PencilLine,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import AuthLayout from '../components/auth/AuthLayout.jsx';
import OtpInput from '../components/auth/OtpInput.tsx';
import { ApiError } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useShop } from '../context/ShopContext.tsx';
import type { PendingSignup } from '../types/account.ts';
import { pendingSignup } from '../utils/pendingSignup.ts';

const IMAGES = {
  buyer: 'https://images.unsplash.com/photo-1555529669-e69e7aa0ba9a?w=1000&h=1400&fit=crop&auto=format&q=80',
  seller: 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=1000&h=1400&fit=crop&auto=format&q=80',
};

type Notice = { tone: 'error' | 'info' | 'success'; text: string } | null;
/** Why the code can't be entered right now. */
type Block = 'expired' | 'locked' | 'gone' | null;

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** Re-renders every second so the countdowns move. */
function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** "jane.doe@gmail.com" -> "ja•••••@gmail.com" for the page heading (full address in the title tooltip). */
const maskEmail = (email: string) => {
  const [user, domain] = email.split('@');
  if (!domain) return email;
  const keep = user.length <= 2 ? 1 : 2;
  return `${user.slice(0, keep)}${'•'.repeat(Math.min(6, Math.max(2, user.length - keep)))}@${domain}`;
};

// Step 2 of sign-up: enter the 6-digit code emailed by POST /api/auth/register.
// On success the account is created and signed in; GuestRoute then sends sellers to the
// Seller Center and customers to the homepage (or the page that sent them to sign up).
export default function VerifyEmailPage() {
  const { verifyEmail, resendCode } = useAuth();
  const { notify } = useShop();
  const navigate = useNavigate();
  const location = useLocation();
  const now = useNow();

  const [pending, setPending] = useState<PendingSignup | null>(() => pendingSignup.get());
  const [code, setCode] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [notice, setNotice] = useState<Notice>(null);
  const [block, setBlock] = useState<Block>(null);
  const [attemptsLeft, setAttemptsLeft] = useState<number | null>(null);
  const [shake, setShake] = useState(0);
  const [focusKey, setFocusKey] = useState(0);

  if (!pending) return <Navigate to="/register" replace state={location.state} />;

  const isSeller = pending.accountType === 'seller';
  const codeLength = 6;
  const expiresMs = pending.expiresAt - now;
  const resendMs = pending.resendAt - now;
  const expired = block === 'expired' || expiresMs <= 0;
  const locked = block === 'locked';
  const gone = block === 'gone';
  const canType = !verifying && !expired && !locked && !gone;
  const canResend = !resending && !verifying && !gone && resendMs <= 0;

  const restart = () => {
    pendingSignup.clear();
    navigate(isSeller ? '/register?type=seller' : '/register', {
      replace: true,
      state: { ...(location.state as object | null), prefill: { name: pending.name, email: pending.email, shopName: pending.shopName } },
    });
  };

  const submit = async (otp: string) => {
    if (!canType || otp.length !== codeLength) return;
    setVerifying(true);
    setNotice(null);
    try {
      const user = await verifyEmail({ email: pending.email, ticket: pending.ticket, otp });
      pendingSignup.clear();
      const first = user.name.split(' ')[0];
      notify(
        user.role === 'seller'
          ? `Your email is verified, ${first}. We’ll review ${user.seller?.shopName ?? 'your shop'} and let you know here.`
          : `Welcome to ShopSphere, ${first}! Your account is ready.`,
        { title: user.role === 'seller' ? 'Seller account created' : 'Email verified' },
      );
      // Signed in now: GuestRoute redirects by role.
    } catch (err) {
      setVerifying(false);
      setCode('');
      const e = err instanceof ApiError ? (err as ApiError & { code?: string; data?: Record<string, unknown> }) : null;
      const message = e?.message ?? 'Can’t reach the server. Check your connection and try again.';
      switch (e?.code) {
        case 'OTP_INVALID':
          setAttemptsLeft(Number(e.data?.attemptsLeft ?? 0));
          setNotice({ tone: 'error', text: message });
          setShake((n) => n + 1);
          setFocusKey((n) => n + 1);
          break;
        case 'OTP_LOCKED':
          setAttemptsLeft(0);
          setBlock('locked');
          setNotice({ tone: 'error', text: message });
          setShake((n) => n + 1);
          break;
        case 'OTP_EXPIRED':
          setBlock('expired');
          setNotice({ tone: 'error', text: message });
          break;
        case 'SESSION_INVALID':
        case 'OTP_USED':
        case 'ACCOUNT_EXISTS':
        case 'SHOP_NAME_TAKEN':
          pendingSignup.clear();
          setBlock('gone');
          setNotice({ tone: 'error', text: message });
          break;
        default:
          setNotice({ tone: 'error', text: message });
          setFocusKey((n) => n + 1);
      }
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (code.length !== codeLength) {
      setNotice({ tone: 'error', text: `Enter all ${codeLength} digits of the code.` });
      setFocusKey((n) => n + 1);
      return;
    }
    submit(code);
  };

  const onResend = async () => {
    if (!canResend) return;
    setResending(true);
    setNotice(null);
    try {
      const { message, verification } = await resendCode({ email: pending.email, ticket: pending.ticket });
      setPending(pendingSignup.save(verification, pending));
      setCode('');
      setBlock(null);
      setAttemptsLeft(null);
      setNotice({ tone: 'success', text: message });
      setFocusKey((n) => n + 1);
    } catch (err) {
      const e = err instanceof ApiError ? (err as ApiError & { code?: string; data?: Record<string, unknown> }) : null;
      const retryAfter = Number(e?.data?.retryAfter);
      if ((e?.code === 'OTP_COOLDOWN' || e?.code === 'OTP_LIMIT' || e?.code === 'RATE_LIMITED') && retryAfter > 0) {
        // Trust the server's wait time over ours.
        setPending(pendingSignup.put({ ...pending, resendAt: Date.now() + retryAfter * 1000 }));
      }
      if (e?.code === 'SESSION_INVALID') {
        pendingSignup.clear();
        setBlock('gone');
      }
      setNotice({ tone: 'error', text: e?.message ?? 'Can’t reach the server. Check your connection and try again.' });
    } finally {
      setResending(false);
    }
  };

  const statusLine = gone ? null : locked ? (
    <span className="otp-status otp-status--error">
      <LockKeyhole size={15} aria-hidden="true" /> Code locked after too many tries. Request a new one.
    </span>
  ) : expired ? (
    <span className="otp-status otp-status--error">
      <Clock3 size={15} aria-hidden="true" /> This code has expired. Request a new one.
    </span>
  ) : (
    <span className={`otp-status ${expiresMs < 60_000 ? 'otp-status--warn' : ''}`}>
      <Clock3 size={15} aria-hidden="true" /> Code expires in <strong>{clock(expiresMs)}</strong>
      {attemptsLeft !== null && attemptsLeft > 0 && (
        <>
          {' '}
          · {attemptsLeft} {attemptsLeft === 1 ? 'try' : 'tries'} left
        </>
      )}
    </span>
  );

  return (
    <AuthLayout
      variant="signup"
      image={isSeller ? IMAGES.seller : IMAGES.buyer}
      eyebrow="One last step"
      heading={
        <>
          Check your inbox. <span className="auth__highlight">Your code is waiting.</span>
        </>
      }
      text={
        isSeller
          ? 'Verifying your email keeps your shop and your payouts safe. It takes less than a minute.'
          : 'Verifying your email keeps your orders and account safe. It takes less than a minute.'
      }
      asideExtra={
        <ol className="verify-steps">
          <li className="is-done">
            <CheckCircle2 size={18} aria-hidden="true" /> {isSeller ? 'Shop details sent' : 'Account details sent'}
          </li>
          <li className="is-current">
            <MailCheck size={18} aria-hidden="true" /> Verify your email
          </li>
          <li>
            <ArrowRight size={18} aria-hidden="true" /> {isSeller ? 'Set up your shop while we review it' : 'Start shopping'}
          </li>
        </ol>
      }
    >
      <div className="auth__form-head verify-head">
        <span className="verify-head__icon" aria-hidden="true">
          <MailCheck size={28} />
        </span>
        <h1>Verify your email</h1>
        <p>
          We sent a {codeLength}-digit code to{' '}
          <strong className="verify-head__email" title={pending.email}>
            {maskEmail(pending.email)}
          </strong>
          .{' '}
          <button type="button" className="link-sm verify-head__change" onClick={restart} disabled={verifying}>
            <PencilLine size={13} aria-hidden="true" /> Change email
          </button>
        </p>
      </div>

      {notice && (
        <div
          className={`form-alert ${notice.tone === 'success' ? 'form-alert--success' : notice.tone === 'info' ? 'form-alert--info' : ''}`}
          role={notice.tone === 'error' ? 'alert' : 'status'}
        >
          {notice.tone === 'success' ? <CheckCircle2 size={18} aria-hidden="true" /> : <AlertCircle size={18} aria-hidden="true" />}
          <span>{notice.text}</span>
        </div>
      )}

      {gone ? (
        <div className="verify-gone">
          <p>Start again to get a new code. Your details are filled in for you.</p>
          <div className="verify-gone__actions">
            <button type="button" className="btn btn--primary" onClick={restart}>
              Sign up again <ArrowRight size={17} />
            </button>
            <Link to="/login" className="btn btn--ghost">
              Sign in instead
            </Link>
          </div>
        </div>
      ) : (
        <form className="auth__form verify-form" onSubmit={onSubmit} noValidate>
          <div key={shake} className={shake ? 'verify-form__shake' : undefined}>
            <OtpInput
              value={code}
              onChange={(v) => {
                setCode(v);
                if (notice?.tone === 'error' && !locked && !expired) setNotice(null);
              }}
              onComplete={submit}
              length={codeLength}
              disabled={!canType}
              invalid={notice?.tone === 'error' && !gone}
              autoFocus
              focusKey={focusKey}
              describedBy="otp-status"
            />
          </div>

          <div id="otp-status" className="verify-form__status" aria-live="polite">
            {statusLine}
          </div>

          <button
            type="submit"
            className="btn btn--primary btn--block auth__submit"
            disabled={!canType || code.length !== codeLength}
          >
            {verifying ? (
              <>
                <Loader2 size={18} className="spin" /> Verifying…
              </>
            ) : (
              <>
                Verify email <ArrowRight size={18} className="auth__submit-arrow" />
              </>
            )}
          </button>

          <div className="verify-resend">
            <span>Didn’t get the code?</span>
            <button type="button" className="verify-resend__btn" onClick={onResend} disabled={!canResend}>
              {resending ? (
                <>
                  <Loader2 size={15} className="spin" /> Sending…
                </>
              ) : resendMs > 0 ? (
                <>
                  <RefreshCw size={15} aria-hidden="true" /> Resend code in {clock(resendMs)}
                </>
              ) : (
                <>
                  <RefreshCw size={15} aria-hidden="true" /> Resend code
                </>
              )}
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
      )}
    </AuthLayout>
  );
}
