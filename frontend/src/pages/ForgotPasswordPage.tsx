import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock3,
  Inbox,
  KeyRound,
  Loader2,
  LockKeyhole,
  Mail,
  MailCheck,
  PencilLine,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { ApiError } from '../api/client.ts';
import { passwordResetApi } from '../api/passwordResetApi.ts';
import AuthLayout from '../components/auth/AuthLayout.jsx';
import FormField from '../components/auth/FormField.jsx';
import OtpInput from '../components/auth/OtpInput.tsx';
import PasswordStrength from '../components/auth/PasswordStrength.jsx';
import { useShop } from '../context/ShopContext.tsx';
import useNow from '../hooks/useNow.ts';
import type { FieldErrors, PendingReset } from '../types/account.ts';
import { validatePassword } from '../utils/accountValidation.ts';
import { clock, maskEmail } from '../utils/otpDisplay.ts';
import { pendingReset } from '../utils/pendingReset.ts';
import { signInPause } from '../utils/signInPause.ts';

const IMAGE = 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=1000&h=1400&fit=crop&auto=format&q=80';
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const CODE_LENGTH = 6;

type Step = 'email' | 'code' | 'password' | 'done';
type Notice = { tone: 'error' | 'info' | 'success'; text: string } | null;
/** Why the code can't be entered right now. */
type CodeBlock = 'expired' | 'locked' | null;

const OFFLINE = 'Can’t reach the server. Check your connection and try again.';
const asApiError = (err: unknown) => (err instanceof ApiError ? err : null);

const STEPS: { key: Exclude<Step, 'done'>; label: string; icon: typeof Mail }[] = [
  { key: 'email', label: 'Enter your email', icon: Mail },
  { key: 'code', label: 'Enter the 6-digit code', icon: MailCheck },
  { key: 'password', label: 'Choose a new password', icon: KeyRound },
];

// Forgot password: email -> emailed code -> new password -> done.
//
// The reset token (returned by a correct code) lives only in this component's state: never in
// localStorage / sessionStorage, gone if the tab closes. The email and countdowns are kept in
// sessionStorage so a refresh on the code step doesn't lose the place.
export default function ForgotPasswordPage() {
  const { notify } = useShop();
  const navigate = useNavigate();
  const location = useLocation();
  const now = useNow();

  const [pending, setPending] = useState<PendingReset | null>(() => pendingReset.get());
  const [step, setStep] = useState<Step>(() => (pendingReset.get() ? 'code' : 'email'));
  const [email, setEmail] = useState<string>(
    () => pendingReset.get()?.email ?? (location.state as { email?: string } | null)?.email ?? '',
  );
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);

  // Code step
  const [code, setCode] = useState('');
  const [codeBlock, setCodeBlock] = useState<CodeBlock>(null);
  const [attemptsLeft, setAttemptsLeft] = useState<number | null>(null);
  const [resending, setResending] = useState(false);
  const [shake, setShake] = useState(0);
  const [focusKey, setFocusKey] = useState(0);

  // Password step
  const [reset, setReset] = useState<{ token: string; expiresAt: number } | null>(null);
  const [form, setForm] = useState({ newPassword: '', confirmPassword: '' });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [tokenProblem, setTokenProblem] = useState('');

  const goTo = (next: Step, message: Notice = null) => {
    setStep(next);
    setNotice(message);
    window.scrollTo(0, 0);
  };

  /** Back to the email step, keeping the address. */
  const restart = (message: Notice = null) => {
    pendingReset.clear();
    setPending(null);
    setReset(null);
    setCode('');
    setCodeBlock(null);
    setAttemptsLeft(null);
    setTokenProblem('');
    setForm({ newPassword: '', confirmPassword: '' });
    goTo('email', message);
  };

  // ---------- Step 1: email ----------

  const requestCode = async (address: string) => {
    const res = await passwordResetApi.forgotPassword(address);
    const saved = pendingReset.save(res.verification);
    setPending(saved);
    setCode('');
    setCodeBlock(null);
    setAttemptsLeft(null);
    return res.message;
  };

  const onEmailSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const address = email.trim().toLowerCase();
    if (!address) return setErrors({ email: 'Email is required' });
    if (!EMAIL_RE.test(address)) return setErrors({ email: 'Please enter a valid email address' });
    setErrors({});
    setBusy(true);
    setNotice(null);
    try {
      const message = await requestCode(address);
      setEmail(address);
      goTo('code', { tone: 'success', text: message });
      setFocusKey((n) => n + 1);
    } catch (err) {
      const apiErr = asApiError(err);
      // A code was sent to this address moments ago: carry on with it.
      if (apiErr?.code === 'OTP_COOLDOWN' && pending?.email === address) {
        goTo('code', { tone: 'info', text: 'We sent you a code a moment ago. Enter it below.' });
      } else {
        setErrors(apiErr?.errors ?? {});
        setNotice({ tone: 'error', text: apiErr?.message ?? OFFLINE });
      }
    } finally {
      setBusy(false);
    }
  };

  // ---------- Step 2: code ----------

  const expiresMs = pending ? pending.expiresAt - now : 0;
  const resendMs = pending ? pending.resendAt - now : 0;
  const codeExpired = codeBlock === 'expired' || expiresMs <= 0;
  const codeLocked = codeBlock === 'locked';
  const canType = !busy && !codeExpired && !codeLocked;
  const canResend = !resending && !busy && resendMs <= 0;

  const submitCode = async (otp: string) => {
    if (!pending || !canType || otp.length !== CODE_LENGTH) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await passwordResetApi.verifyResetCode(pending.email, otp);
      pendingReset.clear();
      setReset({ token: res.data.resetToken, expiresAt: Date.now() + res.data.expiresIn * 1000 });
      goTo('password', { tone: 'success', text: 'Code verified. Now choose a new password.' });
    } catch (err) {
      const apiErr = asApiError(err);
      setCode('');
      const text = apiErr?.message ?? OFFLINE;
      switch (apiErr?.code) {
        case 'OTP_INVALID':
          setAttemptsLeft(apiErr.data.attemptsLeft ?? 0);
          setShake((n) => n + 1);
          setFocusKey((n) => n + 1);
          break;
        case 'OTP_LOCKED':
          setAttemptsLeft(0);
          setCodeBlock('locked');
          setShake((n) => n + 1);
          break;
        case 'OTP_EXPIRED':
        case 'OTP_USED':
          setCodeBlock('expired');
          break;
        default:
          setFocusKey((n) => n + 1);
      }
      setNotice({ tone: 'error', text });
    } finally {
      setBusy(false);
    }
  };

  const onCodeSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (code.length !== CODE_LENGTH) {
      setNotice({ tone: 'error', text: `Enter all ${CODE_LENGTH} digits of the code.` });
      setFocusKey((n) => n + 1);
      return;
    }
    submitCode(code);
  };

  const onResend = async () => {
    if (!pending || !canResend) return;
    setResending(true);
    setNotice(null);
    try {
      await requestCode(pending.email);
      setNotice({ tone: 'success', text: 'A new code is on its way. The previous code no longer works.' });
      setFocusKey((n) => n + 1);
    } catch (err) {
      const apiErr = asApiError(err);
      const retryAfter = apiErr?.data.retryAfter ?? 0;
      if (retryAfter > 0) setPending(pendingReset.put({ ...pending, resendAt: Date.now() + retryAfter * 1000 }));
      setNotice({ tone: 'error', text: apiErr?.message ?? OFFLINE });
    } finally {
      setResending(false);
    }
  };

  // ---------- Step 3: new password ----------

  const tokenMs = reset ? reset.expiresAt - now : 0;
  const tokenExpired = !reset || tokenMs <= 0;

  const update = (field: 'newPassword' | 'confirmPassword') => (e: ChangeEvent<HTMLInputElement>) => {
    setForm((f) => ({ ...f, [field]: e.target.value }));
    if (errors[field]) setErrors((er) => ({ ...er, [field]: undefined }));
    if (notice?.tone === 'error') setNotice(null);
  };

  const onPasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || !reset) return;
    const found = validatePassword({ currentPassword: '', ...form }, false);
    setErrors(found);
    if (Object.keys(found).length) return;
    if (tokenExpired) {
      setTokenProblem('Your reset session has expired. Please request a new code.');
      return;
    }

    setBusy(true);
    setNotice(null);
    try {
      const res = await passwordResetApi.resetPassword(reset.token, form.newPassword, form.confirmPassword);
      // The server ends a pause after wrong passwords too.
      signInPause.clear();
      setReset(null);
      setForm({ newPassword: '', confirmPassword: '' });
      notify('Sign in with your new password.', { title: 'Password changed' });
      goTo('done', { tone: 'success', text: res.message });
    } catch (err) {
      const apiErr = asApiError(err);
      if (apiErr?.code?.startsWith('RESET_TOKEN_')) {
        setReset(null);
        setTokenProblem(apiErr.message);
      } else {
        setErrors(apiErr?.errors ?? {});
        setNotice({ tone: 'error', text: apiErr?.message ?? OFFLINE });
      }
    } finally {
      setBusy(false);
    }
  };

  // ---------- View ----------

  // The code step needs its pending request; without one, start from the email step.
  const view: Step = step === 'code' && !pending ? 'email' : step;
  const stepIndex = view === 'done' ? STEPS.length : STEPS.findIndex((s) => s.key === view);

  const alert = notice && (
    <div
      className={`form-alert ${notice.tone === 'success' ? 'form-alert--success' : notice.tone === 'info' ? 'form-alert--info' : ''}`}
      role={notice.tone === 'error' ? 'alert' : 'status'}
    >
      {notice.tone === 'error' ? <AlertCircle size={18} aria-hidden="true" /> : <CheckCircle2 size={18} aria-hidden="true" />}
      <span>{notice.text}</span>
    </div>
  );

  const head = (icon: ReactNode, title: string, text: ReactNode) => (
    <div className="auth__form-head verify-head">
      <span className="verify-head__icon" aria-hidden="true">
        {icon}
      </span>
      <h1>{title}</h1>
      <p>{text}</p>
    </div>
  );

  const backToLogin = (
    <p className="reset-back">
      <Link to="/login" state={{ email: pending?.email ?? email }}>
        <ArrowLeft size={15} aria-hidden="true" /> Back to sign in
      </Link>
    </p>
  );

  let content: ReactNode;

  if (view === 'email') {
    content = (
      <>
        {head(
          <KeyRound size={28} />,
          'Forgot your password?',
          'Enter the email address you use for ShopSphere and we’ll send you a 6-digit code to reset your password.',
        )}
        {alert}
        <form className="auth__form" onSubmit={onEmailSubmit} noValidate>
          <FormField
            label="Email address"
            type="email"
            name="email"
            autoComplete="email"
            placeholder="you@example.com"
            icon={Mail}
            value={email}
            onChange={(e: ChangeEvent<HTMLInputElement>) => {
              setEmail(e.target.value);
              if (errors.email) setErrors({});
            }}
            error={errors.email}
            disabled={busy}
            autoFocus
          />
          <button type="submit" className="btn btn--primary btn--lg btn--block auth__submit" disabled={busy}>
            {busy ? (
              <>
                <Loader2 size={18} className="spin" /> Sending code…
              </>
            ) : (
              <>
                Send verification code <ArrowRight size={18} className="auth__submit-arrow" />
              </>
            )}
          </button>
        </form>
        {backToLogin}
      </>
    );
  } else if (view === 'code' && pending) {
    const status = codeLocked ? (
      <span className="otp-status otp-status--error">
        <LockKeyhole size={15} aria-hidden="true" /> Code locked after too many tries. Request a new one.
      </span>
    ) : codeExpired ? (
      <span className="otp-status otp-status--error">
        <Clock3 size={15} aria-hidden="true" /> This code is no longer valid. Request a new one.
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

    content = (
      <>
        {head(
          <MailCheck size={28} />,
          'Enter the verification code',
          <>
            If an account exists for{' '}
            <strong className="verify-head__email" title={pending.email}>
              {maskEmail(pending.email)}
            </strong>
            , we’ve sent it a {CODE_LENGTH}-digit code.{' '}
            <button type="button" className="link-sm verify-head__change" onClick={() => restart()} disabled={busy}>
              <PencilLine size={13} aria-hidden="true" /> Change email
            </button>
          </>,
        )}
        {alert}
        <form className="auth__form verify-form" onSubmit={onCodeSubmit} noValidate>
          <div key={shake} className={shake ? 'verify-form__shake' : undefined}>
            <OtpInput
              value={code}
              onChange={(v) => {
                setCode(v);
                if (notice?.tone === 'error' && !codeLocked && !codeExpired) setNotice(null);
              }}
              onComplete={submitCode}
              length={CODE_LENGTH}
              disabled={!canType}
              invalid={notice?.tone === 'error'}
              autoFocus
              focusKey={focusKey}
              describedBy="reset-otp-status"
            />
          </div>
          <div id="reset-otp-status" className="verify-form__status" aria-live="polite">
            {status}
          </div>
          <button type="submit" className="btn btn--primary btn--block auth__submit" disabled={!canType || code.length !== CODE_LENGTH}>
            {busy ? (
              <>
                <Loader2 size={18} className="spin" /> Verifying…
              </>
            ) : (
              <>
                Verify code <ArrowRight size={18} className="auth__submit-arrow" />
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
        {backToLogin}
      </>
    );
  } else if (view === 'password') {
    content = tokenProblem ? (
      <>
        {head(<Clock3 size={28} />, 'Reset session ended', tokenProblem)}
        <div className="verify-gone">
          <div className="verify-gone__actions">
            <button type="button" className="btn btn--primary" onClick={() => restart()}>
              Request a new code <ArrowRight size={17} />
            </button>
            <Link to="/login" className="btn btn--ghost">
              Back to sign in
            </Link>
          </div>
        </div>
      </>
    ) : (
      <>
        {head(
          <LockKeyhole size={28} />,
          'Create a new password',
          'Choose a strong password you don’t use on any other website.',
        )}
        {alert}
        <form className="auth__form" onSubmit={onPasswordSubmit} noValidate>
          {/* Lets password managers save the new password under the right account. */}
          <input type="email" name="username" autoComplete="username" value={email} readOnly hidden />
          <FormField
            label="New password"
            type="password"
            name="newPassword"
            autoComplete="new-password"
            placeholder="Create a strong password"
            value={form.newPassword}
            onChange={update('newPassword')}
            error={errors.newPassword}
            disabled={busy}
            autoFocus
          />
          <PasswordStrength password={form.newPassword} />
          <FormField
            label="Confirm new password"
            type="password"
            name="confirmPassword"
            autoComplete="new-password"
            placeholder="Type it again"
            value={form.confirmPassword}
            onChange={update('confirmPassword')}
            error={errors.confirmPassword}
            disabled={busy}
          />
          <button type="submit" className="btn btn--primary btn--lg btn--block auth__submit" disabled={busy}>
            {busy ? (
              <>
                <Loader2 size={18} className="spin" /> Saving…
              </>
            ) : (
              <>
                Reset password <ArrowRight size={18} className="auth__submit-arrow" />
              </>
            )}
          </button>
          <p className={`otp-status reset-timer ${tokenMs < 60_000 ? 'otp-status--warn' : ''}`}>
            <Clock3 size={15} aria-hidden="true" /> For your security, finish within <strong>{clock(tokenMs)}</strong>
          </p>
        </form>
      </>
    );
  } else {
    content = (
      <div className="reset-done">
        <span className="reset-done__icon" aria-hidden="true">
          <CheckCircle2 size={34} />
        </span>
        <h1>Password changed</h1>
        <p>
          Your password has been reset successfully. For your security, we’ve signed you out on every device and sent a
          confirmation to your email.
        </p>
        <button
          type="button"
          className="btn btn--primary btn--lg btn--block"
          onClick={() => navigate('/login', { replace: true, state: { email } })}
        >
          Sign in with your new password <ArrowRight size={18} />
        </button>
      </div>
    );
  }

  return (
    <AuthLayout
      image={IMAGE}
      eyebrow="Account recovery"
      heading="Back into your account in three quick steps."
      text="We’ll check it’s really you with a code sent to your email, then you can choose a new password."
      asideExtra={
        <ol className="verify-steps">
          {STEPS.map(({ key, label, icon: Icon }, i) => (
            <li key={key} className={i < stepIndex ? 'is-done' : i === stepIndex ? 'is-current' : undefined}>
              {i < stepIndex ? <CheckCircle2 size={18} aria-hidden="true" /> : <Icon size={18} aria-hidden="true" />} {label}
            </li>
          ))}
        </ol>
      }
    >
      {content}
    </AuthLayout>
  );
}
