import { AlertCircle, ArrowLeft, CalendarClock, CheckCircle2, Loader2, RotateCcw, ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { accountDataApi } from '../api/accountDataApi.ts';
import AuthLayout from '../components/auth/AuthLayout.jsx';
import useNow from '../hooks/useNow.ts';
import { readApiError } from '../utils/accountValidation.ts';
import { daysUntil } from '../utils/accountData.ts';
import { formatDate } from '../utils/orderStatus.ts';
import { pendingRestore } from '../utils/pendingRestore.ts';

const IMAGE = 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=1000&h=1400&fit=crop&auto=format&q=80';

// After a sign-in to a closed account (docs/ACCOUNT_DATA.md): the password (and code) were right, so the
// owner can cancel the deletion here. Nobody is signed in: after keeping the account they sign in again.
export default function RestoreAccountPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const now = useNow();
  const [pending] = useState(() => pendingRestore.get());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [restored, setRestored] = useState<string | null>(null);

  if (!pending && !restored) return <Navigate to="/login" replace />;

  const toLogin = () => {
    pendingRestore.clear();
    navigate('/login', { replace: true, state: location.state });
  };

  const keep = async () => {
    if (busy || !pending) return;
    setBusy(true);
    setError('');
    try {
      const res = await accountDataApi.cancelClosure(pending.restoreToken);
      pendingRestore.clear();
      setRestored(res.email);
    } catch (err) {
      setError(readApiError(err).message);
    } finally {
      setBusy(false);
    }
  };

  const days = pending ? daysUntil(pending.scheduledDeletionAt, now) : 0;
  const tokenOver = pending ? pending.tokenExpiresAt <= now : false;
  const started = pending ? !pending.restoreToken : false;

  return (
    <AuthLayout
      image={IMAGE}
      eyebrow="Account closed"
      heading="Changed your mind? Your account is still here."
      text="Closed accounts are kept for a grace period before they are deleted for good, so you can come back."
    >
      {restored ? (
        <div className="restore">
          <span className="restore__icon restore__icon--ok" aria-hidden="true">
            <CheckCircle2 size={30} />
          </span>
          <h1>Welcome back!</h1>
          <p>
            Your account <strong>{restored}</strong> is restored and won’t be deleted. We’ve sent you an email to confirm. Sign in to continue
            shopping.
          </p>
          <button type="button" className="btn btn--primary btn--block" onClick={toLogin}>
            Sign in
          </button>
        </div>
      ) : (
        pending && (
          <div className="restore">
            <span className="restore__icon" aria-hidden="true">
              <CalendarClock size={30} />
            </span>
            <h1>Your account is scheduled for deletion</h1>
            <p>
              The account <strong>{pending.email}</strong> was closed and will be permanently deleted on{' '}
              <strong>{formatDate(pending.scheduledDeletionAt)}</strong>
              {days > 0 ? ` (in ${days} ${days === 1 ? 'day' : 'days'})` : ''}.
            </p>

            {started ? (
              <p className="form-alert" role="alert">
                <AlertCircle size={18} aria-hidden="true" /> The deletion has already started and can’t be stopped any more. Contact support if you need
                help.
              </p>
            ) : tokenOver ? (
              <>
                <p className="form-alert" role="alert">
                  <AlertCircle size={18} aria-hidden="true" /> This page has expired for your security. Sign in again to keep your account.
                </p>
                <button type="button" className="btn btn--primary btn--block" onClick={toLogin}>
                  Sign in again
                </button>
              </>
            ) : (
              <>
                <ul className="restore__points">
                  <li>
                    <ShieldCheck size={16} aria-hidden="true" /> Everything comes back as it was: orders, wishlist, addresses and settings.
                  </li>
                  <li>
                    <RotateCcw size={16} aria-hidden="true" /> A seller’s products go back on sale.
                  </li>
                </ul>
                {error && (
                  <p className="form-alert" role="alert">
                    <AlertCircle size={18} aria-hidden="true" /> {error}
                  </p>
                )}
                <button type="button" className="btn btn--primary btn--block" onClick={keep} disabled={busy}>
                  {busy ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <RotateCcw size={16} aria-hidden="true" />}
                  {busy ? 'Restoring…' : 'Keep my account'}
                </button>
                <button
                  type="button"
                  className="btn btn--ghost btn--block"
                  onClick={() => {
                    pendingRestore.clear();
                    navigate('/', { replace: true });
                  }}
                  disabled={busy}
                >
                  <Trash2 size={16} aria-hidden="true" /> Continue with the deletion
                </button>
              </>
            )}
            <p className="reset-back">
              <Link to="/login" onClick={() => pendingRestore.clear()}>
                <ArrowLeft size={16} aria-hidden="true" /> Back to login
              </Link>
            </p>
          </div>
        )
      )}
    </AuthLayout>
  );
}
