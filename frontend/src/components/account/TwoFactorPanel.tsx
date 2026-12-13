import { AlertCircle, Mail, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { accountApi } from '../../api/accountApi.ts';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { User } from '../../types/account.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import AccountPanel, { EmptyState } from './AccountPanel.tsx';
import TwoFactorDialog from './TwoFactorDialog.tsx';

interface Props {
  /** Changing it reloads the state (e.g. after a Google account set its first password). */
  reloadKey?: number;
}

// Password & security: two-step sign-in by email code. The switch always shows what the server has saved;
// it only opens the dialog and moves when the change is confirmed.
export default function TwoFactorPanel({ reloadKey = 0 }: Props) {
  const { user, updateUser } = useAuth();
  const { notify } = useShop();
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState('');
  const [retryKey, setRetryKey] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);

  // It may have been turned on or off on another device since this page signed in.
  useEffect(() => {
    let cancelled = false;
    setLoadError('');
    accountApi
      .getProfile()
      .then((res) => {
        if (cancelled) return;
        updateUser(res.user);
        setHasPassword(res.hasPassword);
      })
      .catch((err) => !cancelled && setLoadError(readApiError(err).message));
    return () => {
      cancelled = true;
    };
  }, [reloadKey, retryKey, updateUser]);

  if (!user) return null;
  const on = user.twoFactorEnabled;

  const onChanged = (saved: User) => {
    updateUser(saved);
    setDialogOpen(false);
    if (saved.twoFactorEnabled) {
      notify(`From now on we’ll send a code to ${saved.email} when you sign in.`, { title: 'Two-step sign-in is on' });
    } else {
      notify('You now sign in with your password only.', { title: 'Two-step sign-in is off', variant: 'info' });
    }
  };

  return (
    <AccountPanel
      title="Two-step sign-in"
      description="Add an extra layer of security to your account by requiring an email verification code whenever you sign in."
    >
      {loadError ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load this setting"
          action={
            <button type="button" className="btn btn--ghost" onClick={() => setRetryKey((k) => k + 1)}>
              Try again
            </button>
          }
        >
          {loadError}
        </EmptyState>
      ) : hasPassword === null ? (
        <div className="session-row session-row--skeleton" aria-busy="true" aria-label="Loading two-step sign-in">
          <span className="session-row__icon skeleton" />
          <div className="acc-skeleton-lines">
            <span className="skeleton" />
            <span className="skeleton" />
          </div>
        </div>
      ) : (
        <>
          <div className="two-factor">
            <span className={`two-factor__icon ${on ? 'is-on' : ''}`} aria-hidden="true">
              {on ? <ShieldCheck size={22} /> : <ShieldAlert size={22} />}
            </span>
            <div className="two-factor__text">
              <strong>
                Email code
                <span className={`two-factor__badge ${on ? 'is-on' : ''}`}>{on ? 'Enabled' : 'Disabled'}</span>
              </strong>
              <small>
                <Mail size={14} aria-hidden="true" /> <span>{user.email}</span>
              </small>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={on}
              aria-label="Two-step sign-in"
              className="switch-btn"
              onClick={() => setDialogOpen(true)}
              disabled={!hasPassword}
            >
              <span className="switch-btn__track" aria-hidden="true" />
              {on ? 'On' : 'Off'}
            </button>
          </div>
          <p className="session-list__note">
            <ShieldCheck size={16} aria-hidden="true" />
            <span>
              {!hasPassword
                ? 'You sign in with Google. Set a password above first, then you can turn on two-step sign-in.'
                : on
                  ? 'Signing in takes your password and a 6-digit code, also with Google. To change your email address, turn this off first.'
                  : 'Devices that are already signed in stay signed in. The code is asked for the next time you sign in.'}
            </span>
          </p>
        </>
      )}

      {dialogOpen && (
        <TwoFactorDialog
          action={on ? 'disable' : 'enable'}
          email={user.email}
          onChanged={onChanged}
          onStale={() => {
            setDialogOpen(false);
            setRetryKey((k) => k + 1);
          }}
          onClose={() => setDialogOpen(false)}
        />
      )}
    </AccountPanel>
  );
}
