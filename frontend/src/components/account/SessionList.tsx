import { AlertCircle, LogOut, Monitor, ShieldAlert, Smartphone, Tablet } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { accountApi } from '../../api/accountApi.ts';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import useSignOut from '../../hooks/useSignOut.ts';
import type { SignInSession } from '../../types/account.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { shortDate, timeAgo } from '../../utils/relativeTime.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';
import AccountPanel, { EmptyState } from './AccountPanel.tsx';

const DEVICE_ICONS = { desktop: Monitor, mobile: Smartphone, tablet: Tablet } as const;

const deviceName = (s: SignInSession) => `${s.device.browser} on ${s.device.os}`;

// "::ffff:203.0.113.5" (IPv4 written as IPv6) -> "203.0.113.5"; local addresses aren't worth showing.
const displayIp = (ip: string) => {
  const clean = ip.replace(/^::ffff:/, '');
  return !clean || clean === '::1' || clean === '127.0.0.1' ? '' : clean;
};

interface Props {
  /** Changing it reloads the list (e.g. after a password change signed other devices out). */
  reloadKey?: number;
}

// "Where you're signed in": every device with a live session, with sign-out per device and
// for all of them at once.
export default function SessionList({ reloadKey = 0 }: Props) {
  const { logoutAll } = useAuth();
  const { notify } = useShop();
  const navigate = useNavigate();
  const signOutHere = useSignOut();

  const [sessions, setSessions] = useState<SignInSession[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [retryKey, setRetryKey] = useState(0);
  const [confirm, setConfirm] = useState<SignInSession | 'all' | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  useEffect(() => {
    let cancelled = false;
    setSessions(null);
    setLoadError('');
    accountApi
      .getSessions()
      .then((list) => {
        // This device first, then the most recently active.
        if (!cancelled) setSessions([...list].sort((a, b) => Number(b.current) - Number(a.current)));
      })
      .catch((err) => !cancelled && setLoadError(readApiError(err).message));
    return () => {
      cancelled = true;
    };
  }, [reloadKey, retryKey]);

  const closeDialog = useCallback(() => {
    if (busy) return;
    setConfirm(null);
    setActionError('');
  }, [busy]);

  const onConfirm = async () => {
    if (!confirm) return;
    setBusy(true);
    setActionError('');
    try {
      if (confirm === 'all') {
        await logoutAll();
        notify('You’ve been signed out on every device, including this one.', { title: 'Signed out everywhere', variant: 'info' });
        navigate('/login', { replace: true });
        return;
      }
      await accountApi.revokeSession(confirm.id);
      setSessions((list) => list?.filter((s) => s.id !== confirm.id) ?? null);
      notify(`${deviceName(confirm)} has been signed out.`, { title: 'Device signed out' });
      setConfirm(null);
    } catch (err) {
      setActionError(readApiError(err).message);
    } finally {
      setBusy(false);
    }
  };

  const others = sessions?.filter((s) => !s.current).length ?? 0;

  return (
    <AccountPanel
      title="Where you’re signed in"
      description="Devices with access to your account. Sign out any you don’t use or don’t recognise."
      action={
        sessions && sessions.length > 0 ? (
          <button type="button" className="btn btn--ghost btn--sm session-list__all" onClick={() => setConfirm('all')}>
            <LogOut size={15} aria-hidden="true" /> Sign out of all devices
          </button>
        ) : null
      }
    >
      {sessions === null && !loadError ? (
        <ul className="session-list" aria-busy="true" aria-label="Loading your devices">
          {[0, 1].map((i) => (
            <li key={i} className="session-row session-row--skeleton">
              <span className="session-row__icon skeleton" />
              <div className="acc-skeleton-lines">
                <span className="skeleton" />
                <span className="skeleton" />
              </div>
            </li>
          ))}
        </ul>
      ) : loadError ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load your devices"
          action={
            <button type="button" className="btn btn--ghost" onClick={() => setRetryKey((k) => k + 1)}>
              Try again
            </button>
          }
        >
          {loadError}
        </EmptyState>
      ) : sessions!.length === 0 ? (
        <EmptyState icon={<Monitor size={26} />} title="No other devices">
          You’re not signed in anywhere else.
        </EmptyState>
      ) : (
        <>
          <ul className="session-list">
            {sessions!.map((s) => {
              const Icon = DEVICE_ICONS[s.device.type] ?? Monitor;
              const ip = displayIp(s.ip);
              return (
                <li key={s.id} className={`session-row ${s.current ? 'session-row--current' : ''}`}>
                  <span className="session-row__icon" aria-hidden="true">
                    <Icon size={20} />
                  </span>
                  <div>
                    <strong>
                      {deviceName(s)}
                      {s.current && <span className="session-row__badge">This device</span>}
                    </strong>
                    <small>
                      {s.current ? 'Active now' : `Last active ${timeAgo(s.lastActiveAt)}`}
                      {' · '}Signed in {shortDate(s.signedInAt)}
                      {ip && ` · IP ${ip}`}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => (s.current ? signOutHere() : setConfirm(s))}
                    aria-label={s.current ? 'Sign out of this device' : `Sign out ${deviceName(s)}`}
                  >
                    <LogOut size={15} aria-hidden="true" /> Sign out
                  </button>
                </li>
              );
            })}
          </ul>
          <p className="session-list__note">
            <ShieldAlert size={16} aria-hidden="true" />
            <span>
              {others > 0
                ? 'Don’t recognise a device? Sign it out, then change your password.'
                : 'You’re only signed in on this device.'}{' '}
              Changing your password signs out every other device automatically.
            </span>
          </p>
        </>
      )}

      <ConfirmDialog
        open={confirm !== null}
        tone="danger"
        title={confirm === 'all' ? 'Sign out of all devices?' : 'Sign out this device?'}
        message={
          confirm === 'all'
            ? `You’ll be signed out here and on ${others === 0 ? 'any other device' : others === 1 ? '1 other device' : `${others} other devices`}. You can sign in again at any time.`
            : confirm
              ? `${deviceName(confirm)} will be signed out right away and will need your password to get back in.`
              : ''
        }
        confirmLabel={confirm === 'all' ? 'Sign out everywhere' : 'Sign out device'}
        busy={busy}
        onConfirm={onConfirm}
        onCancel={closeDialog}
      >
        {actionError && (
          <p className="form-alert form-alert--tight" role="alert">
            <AlertCircle size={15} aria-hidden="true" /> {actionError}
          </p>
        )}
      </ConfirmDialog>
    </AccountPanel>
  );
}
