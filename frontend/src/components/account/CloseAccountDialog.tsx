import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  CircleSlash,
  Download,
  Loader2,
  Lock,
  Mail,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { accountDataApi } from '../../api/accountDataApi.ts';
import { ApiError } from '../../api/client.ts';
import useNow from '../../hooks/useNow.ts';
import type { ClosureCheck, ClosureDependency, ClosureReason } from '../../types/accountData.ts';
import type { TwoFactorCode } from '../../types/account.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { CLOSURE_PHRASE, CLOSURE_REASONS } from '../../utils/accountData.ts';
import { formatDate } from '../../utils/orderStatus.ts';
import { clock } from '../../utils/otpDisplay.ts';
import { twoFactorCode } from '../../utils/pendingTwoFactor.ts';
import FormField from '../auth/FormField.jsx';
import OtpInput from '../auth/OtpInput.tsx';

type Step = 'explain' | 'checks' | 'verify' | 'confirm';
const STEPS: { id: Step; label: string }[] = [
  { id: 'explain', label: 'What happens' },
  { id: 'checks', label: 'Checks' },
  { id: 'verify', label: 'Verify' },
  { id: 'confirm', label: 'Confirm' },
];

interface CloseAccountDialogProps {
  onClose: () => void;
  /** Closes this dialog and goes to the data download, to keep a copy first. */
  onDownloadFirst: () => void;
  /**
   * The account is closed. Called at once: the server has ended every session, so the page must leave the
   * signed-in area before the app notices.
   */
  onFinished: (scheduledDeletionAt: string) => void;
}

// Closing the account, in four steps: what is deleted and kept, what still has to be settled, proof that
// the owner is asking (password and/or an emailed code) and the typed confirmation. Nothing changes before
// the last button; the server checks every step again.
export default function CloseAccountDialog({ onClose, onDownloadFirst, onFinished }: CloseAccountDialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState<Step>('explain');
  const [check, setCheck] = useState<ClosureCheck | null>(null);
  const [checkError, setCheckError] = useState('');
  const [checking, setChecking] = useState(false);
  const [reason, setReason] = useState<ClosureReason | ''>('');
  const [reasonText, setReasonText] = useState('');
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [sent, setSent] = useState<TwoFactorCode | null>(null);
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState('');
  const [sending, setSending] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [phrase, setPhrase] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [alert, setAlert] = useState('');
  const now = useNow();

  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const runCheck = useCallback(async () => {
    setChecking(true);
    setCheckError('');
    try {
      const { success: _ok, ...data } = await accountDataApi.closureCheck();
      setCheck(data);
    } catch (err) {
      setCheckError(readApiError(err).message);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    runCheck();
  }, [runCheck]);

  const busy = submitting || sending;
  const leave = () => {
    if (!busy) onClose();
  };

  const sendCode = async () => {
    if (sending) return;
    setSending(true);
    setCodeError('');
    try {
      const res = await accountDataApi.sendClosureCode();
      setSent(twoFactorCode(res.data.challenge));
      setCode('');
    } catch (err) {
      setCodeError(readApiError(err).message);
    } finally {
      setSending(false);
    }
  };

  const verifyNext = (e: FormEvent) => {
    e.preventDefault();
    let ok = true;
    if (check?.verification.password && !password) {
      setPasswordError('Enter your password');
      ok = false;
    }
    if (check?.verification.emailCode) {
      if (!sent) {
        setCodeError('Send yourself a code first');
        ok = false;
      } else if (code.length !== sent.codeLength) {
        setCodeError(`Enter the ${sent.codeLength}-digit code from the email`);
        ok = false;
      }
    }
    if (ok) setStep('confirm');
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting || !acknowledged || phrase.trim() !== CLOSURE_PHRASE) return;
    setSubmitting(true);
    setAlert('');
    try {
      const res = await accountDataApi.requestClosure({
        confirmation: phrase.trim(),
        acknowledged: true,
        ...(check?.verification.password && { password }),
        ...(check?.verification.emailCode && sent && { challengeToken: sent.challengeToken, code }),
        ...(reason && { reason }),
        ...(reason === 'other' && reasonText.trim() && { reasonText: reasonText.trim() }),
      });
      setPassword('');
      onFinished(res.closure.scheduledDeletionAt);
    } catch (err) {
      const apiErr = err instanceof ApiError ? err : null;
      const { message, fields } = readApiError(err);
      if (apiErr?.code === 'CLOSURE_BLOCKED' && apiErr.data.dependencies) {
        setCheck((c) => (c ? { ...c, canClose: false, dependencies: apiErr.data.dependencies as ClosureDependency[] } : c));
        setStep('checks');
      } else if (fields.password) {
        setPasswordError(fields.password);
        setStep('verify');
      } else if (fields.code || (apiErr?.code && /^OTP_|SESSION_INVALID/.test(apiErr.code))) {
        setCodeError(fields.code ?? message);
        setCode('');
        if (apiErr?.code === 'OTP_LOCKED' || apiErr?.code === 'OTP_EXPIRED' || apiErr?.code === 'SESSION_INVALID') setSent(null);
        setStep('verify');
      } else {
        setAlert(message);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const index = STEPS.findIndex((s) => s.id === step);
  const deletionDate = check ? formatDate(check.scheduledDeletionAt) : '';

  return (
    <dialog
      ref={ref}
      className="confirm-dialog setup-dialog close-dialog"
      aria-labelledby="close-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        leave();
      }}
    >
      <header className="setup-dialog__head">
        <div>
          <h2 id="close-dialog-title">Close your account</h2>
          <ol className="close-steps" aria-label="Steps">
            {STEPS.map((s, i) => (
              <li key={s.id} className={i < index ? 'is-done' : i === index ? 'is-current' : ''} aria-current={i === index ? 'step' : undefined}>
                <span aria-hidden="true">{i < index ? <CheckCircle2 size={14} /> : i + 1}</span>
                {s.label}
              </li>
            ))}
          </ol>
        </div>
        <button type="button" className="setup-dialog__close" onClick={leave} disabled={busy} aria-label="Close">
          <X size={20} />
        </button>
      </header>

      <div className="setup-dialog__body close-dialog__body">
        {!check ? (
          checkError ? (
            <div className="close-state">
              <p className="form-alert" role="alert">
                <AlertCircle size={18} aria-hidden="true" /> {checkError}
              </p>
              <div className="confirm-dialog__actions">
                <button type="button" className="btn btn--ghost" onClick={onClose}>
                  Cancel
                </button>
                <button type="button" className="btn btn--primary" onClick={runCheck} disabled={checking}>
                  {checking && <Loader2 size={16} className="spin" />} Try again
                </button>
              </div>
            </div>
          ) : (
            <div className="close-state" aria-busy="true">
              <Loader2 size={22} className="spin" aria-hidden="true" /> Checking your account…
            </div>
          )
        ) : step === 'explain' ? (
          <>
            <p className="close-lead">
              <AlertTriangle size={18} aria-hidden="true" />
              <span>
                Your account will be <strong>deleted for good on {deletionDate}</strong>, {check.graceDays} days from now. Until then you can change
                your mind: just sign in again.
              </span>
            </p>
            <div className="close-columns">
              <section>
                <h3>
                  <Trash2 size={16} aria-hidden="true" /> What will be deleted
                </h3>
                <ul>
                  {check.deleted.map((d) => (
                    <li key={d}>{d}</li>
                  ))}
                </ul>
              </section>
              <section>
                <h3>
                  <ShieldCheck size={16} aria-hidden="true" /> What we keep, and why
                </h3>
                <ul>
                  {check.retained.map((r) => (
                    <li key={r.title}>
                      <strong>{r.title}.</strong> {r.description}
                    </li>
                  ))}
                </ul>
              </section>
            </div>
            <p className="close-tip">
              <Download size={16} aria-hidden="true" />
              <span>
                Want a copy first?{' '}
                <button type="button" className="link-button" onClick={onDownloadFirst}>
                  Download your data
                </button>{' '}
                before closing: it can’t be downloaded afterwards.
              </span>
            </p>
            <label className="close-field">
              <span>Why are you leaving? (optional)</span>
              <select value={reason} onChange={(e) => setReason(e.target.value as ClosureReason | '')}>
                <option value="">Prefer not to say</option>
                {CLOSURE_REASONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            {reason === 'other' && (
              <label className="close-field">
                <span>Tell us more (optional)</span>
                <textarea value={reasonText} onChange={(e) => setReasonText(e.target.value)} maxLength={300} rows={2} />
              </label>
            )}
            <div className="confirm-dialog__actions">
              <button type="button" className="btn btn--ghost" onClick={onClose}>
                Keep my account
              </button>
              <button type="button" className="btn btn--danger" onClick={() => (setStep('checks'), runCheck())}>
                Continue <ArrowRight size={16} aria-hidden="true" />
              </button>
            </div>
          </>
        ) : step === 'checks' ? (
          <>
            {checking ? (
              <div className="close-state" aria-busy="true">
                <Loader2 size={22} className="spin" aria-hidden="true" /> Checking your orders and payments…
              </div>
            ) : check.dependencies.length ? (
              <>
                <p className="close-lead close-lead--blocked">
                  <CircleSlash size={18} aria-hidden="true" />
                  <span>Your account can’t be closed yet. Please settle these first, so nobody is left waiting for an order or a refund:</span>
                </p>
                <ul className="close-deps">
                  {check.dependencies.map((d) => (
                    <li key={d.type}>
                      <strong>{d.title}</strong>
                      <p>{d.message}</p>
                      {d.orderNumbers.length > 0 && (
                        <p className="close-deps__orders">
                          {d.orderNumbers.map((n) => (
                            <span key={n}>#{n}</span>
                          ))}
                          {d.count > d.orderNumbers.length && <span>+{d.count - d.orderNumbers.length} more</span>}
                        </p>
                      )}
                      {d.link && (
                        <Link to={d.link} onClick={onClose} className="close-deps__link">
                          Go there <ArrowRight size={14} aria-hidden="true" />
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="close-lead close-lead--ok">
                <CheckCircle2 size={18} aria-hidden="true" />
                <span>Nothing stands in the way: you have no orders on their way, refunds or payments outstanding.</span>
              </p>
            )}
            <div className="confirm-dialog__actions">
              <button type="button" className="btn btn--ghost" onClick={() => setStep('explain')} disabled={checking}>
                <ArrowLeft size={16} aria-hidden="true" /> Back
              </button>
              {check.dependencies.length ? (
                <button type="button" className="btn btn--ghost" onClick={runCheck} disabled={checking}>
                  <RefreshCw size={16} aria-hidden="true" className={checking ? 'spin' : undefined} /> Check again
                </button>
              ) : (
                <button type="button" className="btn btn--danger" onClick={() => setStep('verify')} disabled={checking}>
                  Continue <ArrowRight size={16} aria-hidden="true" />
                </button>
              )}
            </div>
          </>
        ) : step === 'verify' ? (
          <form onSubmit={verifyNext} noValidate className="close-verify">
            <p className="close-hint">To protect your account, confirm it’s really you.</p>
            {check.verification.password && (
              <FormField
                label="Your password"
                name="password"
                type="password"
                value={password}
                onChange={(e: { target: { value: string } }) => {
                  setPassword(e.target.value);
                  setPasswordError('');
                }}
                error={passwordError}
                icon={Lock}
                autoComplete="current-password"
                maxLength={128}
                autoFocus
              />
            )}
            {check.verification.emailCode && (
              <div className="close-code">
                <span className="close-code__label">
                  <Mail size={16} aria-hidden="true" /> {check.verification.password ? 'Two-step sign-in is on: we’ll also email you a code' : 'We’ll email you a code'}
                </span>
                {sent ? (
                  <>
                    <p className="close-hint">
                      Enter the {sent.codeLength}-digit code we sent to <strong>{sent.email}</strong>
                      {sent.expiresAt > now ? ` · expires in ${clock(sent.expiresAt - now)}` : ' · this code has expired'}
                    </p>
                    <OtpInput
                      value={code}
                      onChange={(v) => {
                        setCode(v);
                        setCodeError('');
                      }}
                      length={sent.codeLength}
                      invalid={Boolean(codeError)}
                      autoFocus={!check.verification.password}
                    />
                    <button type="button" className="link-button" onClick={sendCode} disabled={sending || sent.resendAt > now}>
                      {sent.resendAt > now ? `Send a new code in ${clock(sent.resendAt - now)}` : sending ? 'Sending…' : 'Send a new code'}
                    </button>
                  </>
                ) : (
                  <button type="button" className="btn btn--ghost" onClick={sendCode} disabled={sending}>
                    {sending ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Mail size={16} aria-hidden="true" />} Email me a code
                  </button>
                )}
                {codeError && (
                  <p className="field__error" role="alert">
                    {codeError}
                  </p>
                )}
              </div>
            )}
            <div className="confirm-dialog__actions">
              <button type="button" className="btn btn--ghost" onClick={() => setStep('checks')}>
                <ArrowLeft size={16} aria-hidden="true" /> Back
              </button>
              <button type="submit" className="btn btn--danger">
                Continue <ArrowRight size={16} aria-hidden="true" />
              </button>
            </div>
          </form>
        ) : step === 'confirm' ? (
          <form onSubmit={submit} noValidate className="close-confirm">
            <label className="close-check">
              <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} />
              <span>
                I understand that I’ll be signed out everywhere, and that my account and personal data will be permanently deleted on{' '}
                <strong>{deletionDate}</strong> unless I sign in before then. This can’t be undone after that date.
              </span>
            </label>
            <label className="close-field">
              <span>
                Type <strong className="close-phrase">{CLOSURE_PHRASE}</strong> to confirm
              </span>
              <input
                type="text"
                value={phrase}
                onChange={(e) => setPhrase(e.target.value)}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={40}
                aria-invalid={phrase.length > 0 && phrase.trim() !== CLOSURE_PHRASE}
              />
            </label>
            {alert && (
              <p className="form-alert" role="alert">
                <AlertCircle size={18} aria-hidden="true" /> {alert}
              </p>
            )}
            <div className="confirm-dialog__actions">
              <button type="button" className="btn btn--ghost" onClick={() => setStep('verify')} disabled={submitting}>
                <ArrowLeft size={16} aria-hidden="true" /> Back
              </button>
              <button type="submit" className="btn btn--danger" disabled={submitting || !acknowledged || phrase.trim() !== CLOSURE_PHRASE}>
                {submitting ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Trash2 size={16} aria-hidden="true" />}
                {submitting ? 'Closing…' : 'Close my account'}
              </button>
            </div>
          </form>
        ) : null}
      </div>
    </dialog>
  );
}
