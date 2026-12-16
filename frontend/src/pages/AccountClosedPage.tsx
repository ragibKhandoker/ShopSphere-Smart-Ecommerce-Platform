import { CheckCircle2, LogIn, MailCheck, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { daysUntil } from '../utils/accountData.ts';
import { formatDate } from '../utils/orderStatus.ts';
import { closedAccount } from '../utils/pendingRestore.ts';

// Right after closing an account (docs/ACCOUNT_DATA.md): when it will be deleted and how to keep it. Outside
// the signed-in area, because the account was signed out everywhere at that moment.
export default function AccountClosedPage() {
  const { user, logout, sessionNotice, clearSessionNotice } = useAuth();
  const [scheduledAt] = useState(() => closedAccount.get());

  // The server already ended every session of the account: forget it in this tab and the others too.
  useEffect(() => {
    if (user) void logout();
  }, [user, logout]);

  // Only for the moment right after closing: once this page is left, sign-in pages work as usual.
  useEffect(() => () => closedAccount.clear(), []);

  // Being signed out was expected: no "you were signed out" notice on the next sign-in page.
  useEffect(() => {
    if (sessionNotice) clearSessionNotice();
  }, [sessionNotice, clearSessionNotice]);

  if (!scheduledAt) return <Navigate to="/" replace />;
  const days = daysUntil(scheduledAt);

  return (
    <main className="container closed-page">
      <section className="closed-card" aria-labelledby="closed-title">
        <span className="close-done__icon" aria-hidden="true">
          <CheckCircle2 size={30} />
        </span>
        <h1 id="closed-title">Your account is closed</h1>
        <p className="closed-card__lead">
          It will be permanently deleted on <strong>{formatDate(scheduledAt)}</strong>
          {days > 0 ? `, in ${days} ${days === 1 ? 'day' : 'days'}` : ''}.
        </p>
        <ul className="closed-card__points">
          <li>
            <ShieldCheck size={16} aria-hidden="true" /> You’ve been signed out on every device.
          </li>
          <li>
            <MailCheck size={16} aria-hidden="true" /> We’ve sent a confirmation to your email address.
          </li>
          <li>
            <LogIn size={16} aria-hidden="true" /> Changed your mind? Sign in before that date and choose “Keep my account”.
          </li>
        </ul>
        <div className="closed-card__actions">
          <Link to="/" className="btn btn--primary">
            Go to the homepage
          </Link>
          <Link to="/privacy-policy" className="btn btn--ghost">
            Privacy policy
          </Link>
        </div>
      </section>
    </main>
  );
}
