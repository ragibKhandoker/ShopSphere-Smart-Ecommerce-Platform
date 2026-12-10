import { Check, LogOut, Monitor } from 'lucide-react';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import ChangePasswordForm from '../../components/account/ChangePasswordForm.tsx';
import { useAuth } from '../../context/AuthContext.jsx';
import useSignOut from '../../hooks/useSignOut.ts';

const TIPS = [
  'Use at least 8 characters with upper and lower case letters and a number',
  'Add a symbol to make it even stronger',
  'Don’t reuse a password from another website',
  'Never share your password, including with our support team',
];

// Password & security: change password and the current sign-in.
export default function AccountSecurity() {
  const { user } = useAuth();
  const onLogout = useSignOut();

  return (
    <div className="acc-stack">
      <AccountPanel title="Change password" description="Choose a strong password you don’t use anywhere else.">
        <div className="security-grid">
          <ChangePasswordForm />
          <aside className="security-tips" aria-label="Password tips">
            <strong>Tips for a strong password</strong>
            <ul>
              {TIPS.map((t) => (
                <li key={t}>
                  <Check size={15} aria-hidden="true" /> {t}
                </li>
              ))}
            </ul>
          </aside>
        </div>
      </AccountPanel>

      <AccountPanel title="Where you’re signed in">
        <div className="session-row">
          <span className="session-row__icon" aria-hidden="true">
            <Monitor size={20} />
          </span>
          <div>
            <strong>
              This device <span className="session-row__badge">Active now</span>
            </strong>
            <small>Signed in as {user?.email}</small>
          </div>
          <button type="button" className="btn btn--ghost btn--sm" onClick={onLogout}>
            <LogOut size={15} /> Sign out
          </button>
        </div>
      </AccountPanel>
    </div>
  );
}
