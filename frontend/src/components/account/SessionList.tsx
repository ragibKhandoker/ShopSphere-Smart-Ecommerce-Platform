import { AlertCircle, LogOut, Monitor, ShieldAlert } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { accountApi } from '../../api/accountApi.ts';
import { ApiError } from '../../api/client.ts';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import useSignOut from '../../hooks/useSignOut.ts';
import type { SignInSession } from '../../types/account.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { browserText, DEVICE_ICONS, deviceKind, deviceName, displayIp } from '../../utils/device.ts';
import { shortDate, timeAgo } from '../../utils/relativeTime.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';
import AccountPanel, { EmptyState } from './AccountPanel.tsx';

interface Props {
  /** Changing it reloads the list (e.g. after a password change signed other devices out). */
  reloadKey?: number;
  /** A device was signed out here. */
  onChanged?: () => void;
}

const devicesText = (n: number) => (n === 1 ? '1 other device' : `${n} other devices`);

// "Active sessions": everywhere the account is signed in, with sign-out per session, everywhere else, and
// everywhere.
export default function SessionList({ reloadKey = 0, onChanged }: Props) {
  const { logoutAll } = useAuth();
  const { notify } = useShop();
  const navigate = useNavigate();
  const signOutHere = useSignOut();

  const [sessions, setSessions] = useState<SignInSession[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [retryKey, setRetryKey] = useState(0);
  const [confirm, setConfirm] = useState<SignInSession | 'others' | 'all' | null>(null);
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
      if (confirm === 'others') {
        const { data } = await accountApi.revokeOtherSessions();
        setSessions((list) => list?.filter((s) => s.current) ?? null);
        notify(
          data.sessionsRevoked ? `${devicesText(data.sessionsRevoked)} signed out. You’re still signed in here.` : 'You weren’t signed in anywhere else any more.',
          { title: 'Signed out everywhere else' },
        );
      } else {
        // 404: it had ended in the meantime, which is what was wanted.
        await accountApi.revokeSession(confirm.id).catch((err) => {
          if (!(err instanceof ApiError && err.status === 404)) throw err;
        });
        setSessions((list) => list?.filter((s) => s.id !== confirm.id) ?? null);
        notify(`${deviceName(confirm)} has been signed out.`, { title: 'Device signed out' });
      }
      setConfirm(null);
      onChanged?.();
    } catch (err) {
      setActionError(readApiError(err).message);
    } finally {
      setBusy(false);
    }
  };

  const others = sessions?.filter((s) => !s.current).length ?? 0;
  const dialog =
    confirm === 'others'
      ? {
          title: 'Sign out everywhere else?',
          message: `This ends your session on ${devicesText(others)}. This device stays signed in.`,
          label: 'Sign out everywhere else',
        }
      : confirm === 'all'
        ? {
            title: 'Sign out of all devices?',
            message: `You’ll be signed out here and on ${others === 0 ? 'any other device' : devicesText(others)}. You can sign in again at any time.`,
            label: 'Sign out everywhere',
          }
        : confirm
          ? {
              title: 'Sign out this device?',
              message: `${deviceName(confirm)} will be signed out right away and will need your password to get back in.`,
              label: 'Sign out device',
            }
          : { title: '', message: '', label: '' };

  return (
    <AccountPanel
      title={
        <>
          Active sessions
          {sessions && sessions.length > 0 && (
            <span className="session-count" aria-label={`${sessions.length} in total`}>
              {sessions.length}
            </span>
          )}
        </>
      }
      description="Where your account is signed in right now. Sign out any you don’t use or don’t recognise."
      action={
        others > 0 ? (
          <button type="button" className="btn btn--danger btn--sm" onClick={() => setConfirm('others')}>
            <LogOut size={15} aria-hidden="true" /> Sign out everywhere else
          </button>
        ) : null
      }
    >
      {sessions === null && !loadError ? (
        <ul className="session-list" aria-busy="true" aria-label="Loading your active sessions">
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
          title="Couldn’t load your sessions"
          action={
            <button type="button" className="btn btn--ghost" onClick={() => setRetryKey((k) => k + 1)}>
              Try again
            </button>
          }
        >
          {loadError}
        </EmptyState>
      ) : sessions!.length === 0 ? (
        <EmptyState icon={<Monitor size={26} />} title="No active sessions">
          You’re not signed in anywhere else.
        </EmptyState>
      ) : (
        <>
          <ul className="session-list">
            {sessions!.map((s) => {
              const Icon = DEVICE_ICONS[s.device.type] ?? Monitor;
              const ip = displayIp(s.ip);
              const about = [deviceKind(s), browserText(s), s.location, ip && `IP ${ip}`].filter(Boolean).join(' · ');
              return (
                <li key={s.id} className={`session-row ${s.current ? 'session-row--current' : ''}`}>
                  <span className="session-row__icon" aria-hidden="true">
                    <Icon size={20} />
                  </span>
                  <div>
                    <strong>
                      {deviceName(s)}
                      <span className={s.current ? 'session-row__badge' : 'device-badge'}>{s.current ? 'This device' : 'Active'}</span>
                    </strong>
                    {about && <small>{about}</small>}
                    <small>
                      {s.current ? 'Active now' : `Last active ${timeAgo(s.lastActiveAt)}`}
                      {' · '}Signed in {shortDate(s.signedInAt)}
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
              Changing your password signs out every other device automatically.{' '}
              <button type="button" className="session-list__everywhere" onClick={() => setConfirm('all')}>
                Sign out of all devices, including this one
              </button>
            </span>
          </p>
        </>
      )}

      <ConfirmDialog
        open={confirm !== null}
        tone="danger"
        title={dialog.title}
        message={dialog.message}
        confirmLabel={dialog.label}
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
