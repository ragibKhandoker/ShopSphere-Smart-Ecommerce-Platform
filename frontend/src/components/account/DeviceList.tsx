import { AlertCircle, ChevronDown, Loader2, LogOut, Mail, Monitor, ShieldOff, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { accountApi } from '../../api/accountApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import useSignOut from '../../hooks/useSignOut.ts';
import type { DeviceDetails, RecognizedDevice } from '../../types/account.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { browserText, DEVICE_ICONS, deviceName, displayIp } from '../../utils/device.ts';
import { shortDate, timeAgo } from '../../utils/relativeTime.ts';
import ConfirmDialog from '../common/ConfirmDialog.tsx';
import AccountPanel, { EmptyState } from './AccountPanel.tsx';

type Action = 'signOut' | 'revoke' | 'remove';

// What each action asks first, and says afterwards.
const ACTIONS = {
  signOut: {
    title: 'Sign out this device?',
    message: (name: string) => `${name} will be signed out right away. We’ll still recognise it the next time you sign in on it.`,
    confirm: 'Sign out device',
    run: accountApi.signOutDevice,
    doneTitle: 'Device signed out',
    done: (name: string) => `${name} has been signed out.`,
  },
  revoke: {
    title: 'Revoke access for this device?',
    message: (name: string) =>
      `${name} will be signed out and no longer recognised. If someone signs in on it again, we’ll email you. If you don’t know this device, change your password too.`,
    confirm: 'Revoke access',
    run: accountApi.revokeDevice,
    doneTitle: 'Access revoked',
    done: (name: string) => `${name} has been signed out and is no longer recognised.`,
  },
  remove: {
    title: 'Remove this device?',
    message: (name: string) => `${name} will be signed out if it still is signed in, and disappear from this list. Its next sign-in counts as a new device.`,
    confirm: 'Remove device',
    run: accountApi.removeDevice,
    doneTitle: 'Device removed',
    done: (name: string) => `${name} is no longer in your list.`,
  },
} as const;

/** The sessions and exact times of one device, loaded when it is opened. */
function Details({ device }: { device: RecognizedDevice }) {
  const [details, setDetails] = useState<DeviceDetails | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    accountApi
      .getDevice(device.id)
      .then((d) => !cancelled && setDetails(d))
      .catch((err) => !cancelled && setError(readApiError(err).message));
    return () => {
      cancelled = true;
    };
  }, [device.id]);

  const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' });
  const facts: [string, string][] = [
    ['Browser', browserText(device) || 'Unknown'],
    ['Operating system', device.device.os.replace('Unknown system', 'Unknown')],
    ['Approximate location', device.location || 'Unavailable'],
    ['IP address', displayIp(device.ip) || 'Local network'],
    ['First seen', when(device.firstSeenAt)],
    ['Last active', when(device.lastSeenAt)],
  ];

  return (
    <dl className="device-details">
      {facts.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
      <div className="device-details__wide">
        <dt>Signed in</dt>
        <dd>
          {error ||
            (details === null ? (
              <Loader2 size={15} className="spin" aria-label="Loading" />
            ) : details.sessions.length === 0 ? (
              'Not signed in at the moment'
            ) : (
              details.sessions.map((s) => `Since ${when(s.signedInAt)}`).join(', ')
            ))}
        </dd>
      </div>
    </dl>
  );
}

interface Props {
  /** Changing it reloads the list (e.g. after a device was signed out elsewhere on the page). */
  reloadKey?: number;
  /** A device was signed out or revoked here. */
  onChanged?: () => void;
}

// "Recognised devices": the browsers this account has signed in from before, with revoke and remove.
export default function DeviceList({ reloadKey = 0, onChanged }: Props) {
  const { notify } = useShop();
  const signOutHere = useSignOut();

  const [devices, setDevices] = useState<RecognizedDevice[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [loadKey, setLoadKey] = useState(0);
  const [openId, setOpenId] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<{ action: Action; device: RecognizedDevice } | 'others' | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  // The list stays on screen while it reloads.
  useEffect(() => {
    let cancelled = false;
    accountApi
      .getDevices()
      .then((list) => {
        if (cancelled) return;
        setDevices(list);
        setLoadError('');
      })
      .catch((err) => !cancelled && setLoadError(readApiError(err).message));
    return () => {
      cancelled = true;
    };
  }, [reloadKey, loadKey]);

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
      if (confirm === 'others') {
        await accountApi.revokeOtherDevices();
        notify('Only this device can still use your account.', { title: 'Access revoked' });
      } else {
        const { action, device } = confirm;
        await ACTIONS[action].run(device.id);
        notify(ACTIONS[action].done(deviceName(device)), { title: ACTIONS[action].doneTitle });
      }
      setConfirm(null);
      setOpenId(null);
      onChanged?.();
      setLoadKey((k) => k + 1);
    } catch (err) {
      setActionError(readApiError(err).message);
    } finally {
      setBusy(false);
    }
  };

  const others = devices?.filter((d) => !d.current && d.status === 'trusted').length ?? 0;
  const dialog =
    confirm === 'others'
      ? {
          title: 'Revoke access for all other devices?',
          message: `${others === 1 ? '1 other device' : `${others} other devices`} will be signed out and no longer recognised. This device stays signed in. We’ll email you if another one signs in again.`,
          confirm: 'Revoke all others',
        }
      : confirm
        ? { ...ACTIONS[confirm.action], message: ACTIONS[confirm.action].message(deviceName(confirm.device)) }
        : { title: '', message: '', confirm: '' };

  return (
    <AccountPanel
      id="devices"
      title="Recognised devices"
      description="Browsers you’ve signed in with before. Revoke any you don’t recognise."
      action={
        others > 0 ? (
          <button type="button" className="btn btn--ghost btn--sm session-list__all" onClick={() => setConfirm('others')}>
            <ShieldOff size={15} aria-hidden="true" /> Revoke all others
          </button>
        ) : null
      }
    >
      {loadError ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load your devices"
          action={
            <button type="button" className="btn btn--ghost" onClick={() => setLoadKey((k) => k + 1)}>
              Try again
            </button>
          }
        >
          {loadError}
        </EmptyState>
      ) : devices === null ? (
        <ul className="session-list" aria-busy="true" aria-label="Loading your recognised devices">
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
      ) : devices.length === 0 ? (
        <EmptyState icon={<Monitor size={26} />} title="No recognised devices yet">
          The next time you sign in, that browser will appear here.
        </EmptyState>
      ) : (
        <>
          <ul className="session-list">
            {devices.map((d) => {
              const Icon = DEVICE_ICONS[d.device.type] ?? Monitor;
              const name = deviceName(d);
              const open = openId === d.id;
              const revoked = d.status === 'revoked';
              return (
                <li key={d.id} className={`device-item ${revoked ? 'device-item--revoked' : ''}`}>
                  <div className={`session-row ${d.current ? 'session-row--current' : ''}`}>
                    <span className="session-row__icon" aria-hidden="true">
                      <Icon size={20} />
                    </span>
                    <div>
                      <strong>
                        {name}
                        {d.current && <span className="session-row__badge">This device</span>}
                        <span className={`device-badge ${revoked ? 'device-badge--revoked' : ''}`}>{revoked ? 'Revoked' : 'Trusted'}</span>
                      </strong>
                      <small>
                        {d.current ? 'Active now' : `Last active ${timeAgo(d.lastSeenAt)}`}
                        {' · '}First seen {shortDate(d.firstSeenAt)}
                        {d.location && ` · ${d.location}`}
                      </small>
                    </div>
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm device-toggle"
                      aria-expanded={open}
                      aria-controls={`device-${d.id}`}
                      aria-label={`Details of ${name}`}
                      onClick={() => setOpenId(open ? null : d.id)}
                    >
                      Details <ChevronDown size={15} aria-hidden="true" />
                    </button>
                  </div>
                  <div id={`device-${d.id}`} className="device-more" hidden={!open}>
                    {open && (
                      <>
                        <Details device={d} />
                        <div className="device-more__actions">
                          {d.current ? (
                            <button type="button" className="btn btn--ghost btn--sm" onClick={signOutHere}>
                              <LogOut size={15} aria-hidden="true" /> Sign out
                            </button>
                          ) : (
                            <>
                              {d.signedIn && (
                                <button type="button" className="btn btn--ghost btn--sm" onClick={() => setConfirm({ action: 'signOut', device: d })}>
                                  <LogOut size={15} aria-hidden="true" /> Sign out
                                </button>
                              )}
                              {!revoked && (
                                <button type="button" className="btn btn--ghost btn--sm device-danger" onClick={() => setConfirm({ action: 'revoke', device: d })}>
                                  <ShieldOff size={15} aria-hidden="true" /> Revoke access
                                </button>
                              )}
                              <button type="button" className="btn btn--ghost btn--sm device-danger" onClick={() => setConfirm({ action: 'remove', device: d })}>
                                <Trash2 size={15} aria-hidden="true" /> Remove
                              </button>
                            </>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="session-list__note">
            <Mail size={16} aria-hidden="true" />
            <span>We email you whenever your account is signed in to from a device we don’t recognise.</span>
          </p>
        </>
      )}

      <ConfirmDialog
        open={confirm !== null}
        tone="danger"
        title={dialog.title}
        message={dialog.message}
        confirmLabel={dialog.confirm}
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
