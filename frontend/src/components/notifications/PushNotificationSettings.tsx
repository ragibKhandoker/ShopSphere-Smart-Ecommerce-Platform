import { AlertTriangle, BellOff, BellRing, CheckCircle2, Laptop, Loader2, Lock, Monitor, RefreshCw, Send, ShieldAlert, Smartphone, Trash2, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { ApiError } from '../../api/client.ts';
import { pushApi } from '../../api/pushApi.ts';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { PushDevice, PushStatus } from '../../types/push.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { timeAgo } from '../../utils/relativeTime.ts';
import {
  disablePush,
  enablePush,
  forgetPushDevice,
  pushPermission,
  PushProblem,
  pushSupport,
  savedPush,
  watchPermission,
  type PushResult,
  type PushSupport,
} from '../../utils/pushNotifications.ts';

// "Push notifications" on the notification settings page (docs/PUSH_NOTIFICATIONS.md): this browser's state, the
// buttons to turn them on and off, a test, and every device of the account that gets them.

type State = 'loading' | 'error' | 'insecure' | 'unsupported' | 'unconfigured' | 'denied' | 'permission-required' | 'not-enabled' | 'enabled';

const LABELS: Record<Exclude<State, 'loading' | 'error'>, { label: string; tone: 'on' | 'off' | 'warn' | 'bad' }> = {
  enabled: { label: 'Enabled', tone: 'on' },
  'not-enabled': { label: 'Not enabled', tone: 'off' },
  'permission-required': { label: 'Permission required', tone: 'warn' },
  denied: { label: 'Permission denied', tone: 'bad' },
  unsupported: { label: 'Unsupported browser', tone: 'off' },
  insecure: { label: 'Needs HTTPS', tone: 'off' },
  unconfigured: { label: 'Not available yet', tone: 'off' },
};

const deviceIcon = (d: PushDevice) => (d.platform === 'android' ? Smartphone : /Android|iOS|iPhone/.test(d.deviceName) ? Smartphone : /Windows|macOS|Linux|ChromeOS/.test(d.deviceName) ? Laptop : Monitor);

export default function PushNotificationSettings({ compact = false }: { compact?: boolean }) {
  const { user } = useAuth();
  const { notify } = useShop();
  const userId = user?.id ?? '';
  const [support, setSupport] = useState<PushSupport | null>(null);
  const [status, setStatus] = useState<PushStatus | null>(null);
  const [loadError, setLoadError] = useState('');
  const [permission, setPermission] = useState<NotificationPermission>(pushPermission);
  /** The browser's question was closed without an answer. */
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState<'enable' | 'disable' | 'test' | string | null>(null);
  const [last, setLast] = useState<PushResult | null>(() => savedPush(userId)?.last ?? null);
  const [mineId, setMineId] = useState(() => savedPush(userId)?.deviceId ?? '');

  const remember = useCallback(() => {
    const saved = savedPush(userId);
    setLast(saved?.last ?? null);
    setMineId(saved?.deviceId ?? '');
  }, [userId]);

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const [found, { push }] = await Promise.all([pushSupport(), pushApi.status()]);
      setSupport(found);
      setStatus(push);
      remember();
    } catch (err) {
      setLoadError(readApiError(err).message);
    }
  }, [remember]);

  useEffect(() => {
    void load();
  }, [load]);

  // Changed in the browser's settings while the page is open.
  useEffect(
    () =>
      watchPermission(() => {
        setPermission(pushPermission());
        void load();
      }),
    [load],
  );

  const onHere = Boolean(mineId && status?.devices.some((d) => d.id === mineId));
  const state: State = loadError
    ? 'error'
    : !support || !status
      ? 'loading'
      : support === 'insecure'
        ? 'insecure'
        : support === 'unsupported'
          ? 'unsupported'
          : support === 'unconfigured' || !status.configured
            ? 'unconfigured'
            : permission === 'denied'
              ? 'denied'
              : onHere && permission === 'granted'
                ? 'enabled'
                : dismissed || (permission === 'default' && savedPush(userId))
                  ? 'permission-required'
                  : 'not-enabled';

  const enable = async () => {
    setBusy('enable');
    setDismissed(false);
    try {
      const push = await enablePush(userId);
      setStatus(push);
      notify('You’ll get notifications on this device even when ShopSphere is closed.', { title: 'Push notifications are on' });
    } catch (err) {
      if (err instanceof PushProblem && err.reason === 'dismissed') setDismissed(true);
      else notify(err instanceof Error ? err.message : 'Please try again.', { title: 'Couldn’t turn them on', variant: 'error' });
    } finally {
      setPermission(pushPermission());
      remember();
      setBusy(null);
    }
  };

  const disable = async () => {
    setBusy('disable');
    try {
      const push = await disablePush(userId);
      if (push) setStatus(push);
      else await load();
      notify('This device won’t get push notifications any more. Your notifications are still on the site.', { title: 'Push notifications are off' });
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t turn them off', variant: 'error' });
    } finally {
      remember();
      setBusy(null);
    }
  };

  const remove = async (device: PushDevice) => {
    setBusy(device.id);
    try {
      const { push } = await pushApi.remove(device.id);
      setStatus(push);
      await forgetPushDevice(userId, device.id);
      notify(`${device.deviceName} won’t get push notifications any more.`, { title: 'Device removed' });
    } catch (err) {
      if (err instanceof ApiError && err.code === 'NOT_FOUND') await load();
      else notify(readApiError(err).message, { title: 'Couldn’t remove the device', variant: 'error' });
    } finally {
      remember();
      setBusy(null);
    }
  };

  const test = async () => {
    setBusy('test');
    try {
      const res = await pushApi.test();
      notify(res.sent ? 'It may take a few seconds. While this page is open it shows here; otherwise it pops up on your devices.' : res.message, {
        title: res.sent ? res.message : 'Not delivered',
        variant: res.sent ? undefined : 'warning',
      });
      await load();
    } catch (err) {
      notify(readApiError(err).message, { title: 'Couldn’t send a test', variant: 'error' });
    } finally {
      setBusy(null);
    }
  };

  const look = state === 'loading' || state === 'error' ? null : LABELS[state];
  const devices = status?.devices ?? [];

  return (
    <section className={`pushset ${compact ? 'pushset--compact' : ''}`} aria-labelledby="pushset-title" aria-busy={state === 'loading'}>
      <header className="pushset__head">
        <span className={`pushset__icon ${state === 'enabled' ? 'is-on' : ''}`} aria-hidden="true">
          {state === 'enabled' ? <BellRing size={20} /> : <BellOff size={20} />}
        </span>
        <div>
          <h3 id="pushset-title">Push notifications</h3>
          <p>Get order updates, messages and alerts on this device, even when ShopSphere isn’t open.</p>
        </div>
        {look && (
          <span className={`pushset__state is-${look.tone}`} role="status">
            {look.label}
          </span>
        )}
      </header>

      {state === 'loading' && (
        <div className="pushset__skeleton" aria-label="Checking push notifications">
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      )}

      {state === 'error' && (
        <div className="pushset__note is-bad" role="alert">
          <XCircle size={18} aria-hidden="true" />
          <div>
            <strong>Couldn’t check push notifications</strong>
            <p>{loadError}</p>
          </div>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => void load()}>
            <RefreshCw size={15} aria-hidden="true" /> Try again
          </button>
        </div>
      )}

      {state === 'insecure' && (
        <div className="pushset__note">
          <Lock size={18} aria-hidden="true" />
          <p>Browsers only allow push notifications on a secure (HTTPS) connection. Open ShopSphere with https:// to turn them on.</p>
        </div>
      )}

      {state === 'unsupported' && (
        <div className="pushset__note">
          <AlertTriangle size={18} aria-hidden="true" />
          <p>
            This browser can’t receive push notifications. Try a recent Chrome, Edge, Firefox or Opera. On an iPhone or iPad, add ShopSphere to your Home
            Screen (Share → Add to Home Screen) and open it from there. Your notifications are still here on the site.
          </p>
        </div>
      )}

      {state === 'unconfigured' && (
        <div className="pushset__note">
          <AlertTriangle size={18} aria-hidden="true" />
          <p>Push notifications aren’t available on ShopSphere yet. Your notifications are still on the site and by email, as set below.</p>
        </div>
      )}

      {state === 'denied' && (
        <div className="pushset__note is-bad">
          <ShieldAlert size={18} aria-hidden="true" />
          <div>
            <strong>Notifications are blocked for this site</strong>
            <p>
              Your browser won’t let us ask again. To allow them: click the lock or settings icon next to the address bar, set <b>Notifications</b> to{' '}
              <b>Allow</b>, then reload this page and press Enable.
            </p>
          </div>
        </div>
      )}

      {state === 'permission-required' && (
        <div className="pushset__note is-warn">
          <AlertTriangle size={18} aria-hidden="true" />
          <p>Your browser needs your permission. Press Enable and choose <b>Allow</b> when it asks.</p>
        </div>
      )}

      {(state === 'not-enabled' || state === 'permission-required' || state === 'enabled') && (
        <div className="pushset__actions">
          {state === 'enabled' ? (
            <>
              <button type="button" className="btn btn--primary btn--sm" disabled={busy !== null} onClick={test}>
                {busy === 'test' ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Send size={15} aria-hidden="true" />} Send a test
              </button>
              <button type="button" className="btn btn--ghost btn--sm" disabled={busy !== null} onClick={disable}>
                {busy === 'disable' ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <BellOff size={15} aria-hidden="true" />} Disable on this device
              </button>
            </>
          ) : (
            <button type="button" className="btn btn--primary btn--sm" disabled={busy !== null} onClick={enable}>
              {busy === 'enable' ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <BellRing size={15} aria-hidden="true" />} Enable on this device
            </button>
          )}
        </div>
      )}

      {last && state !== 'loading' && (
        <p className={`pushset__last ${last.ok ? 'is-ok' : 'is-bad'}`}>
          {last.ok ? <CheckCircle2 size={15} aria-hidden="true" /> : <XCircle size={15} aria-hidden="true" />}
          <span>
            Last set-up {timeAgo(last.at)}: {last.message}
          </span>
        </p>
      )}

      {devices.length > 0 && (
        <div className="pushset__devices">
          <h4>Devices that get them ({devices.length})</h4>
          <ul>
            {devices.map((d) => {
              const Icon = deviceIcon(d);
              const here = d.id === mineId;
              return (
                <li key={d.id}>
                  <Icon size={18} aria-hidden="true" />
                  <div>
                    <strong>
                      {d.deviceName}
                      {here && <span className="pushset__here">This device</span>}
                    </strong>
                    <small>
                      Added {timeAgo(d.createdAt)}
                      {d.lastSuccessAt ? ` · last delivered ${timeAgo(d.lastSuccessAt)}` : ''}
                      {d.lastFailureAt && (!d.lastSuccessAt || d.lastFailureAt > d.lastSuccessAt) ? ' · last delivery failed' : ''}
                    </small>
                  </div>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm pushset__remove"
                    disabled={busy !== null}
                    onClick={() => (here ? disable() : remove(d))}
                    aria-label={`Stop push notifications on ${d.deviceName}`}
                  >
                    {busy === d.id ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <Trash2 size={15} aria-hidden="true" />}
                    <span>Remove</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {!compact && state !== 'loading' && state !== 'error' && (
        <p className="pushset__hint">What is pushed follows the In-app switches below: switch a kind off there and it isn’t pushed either.</p>
      )}
    </section>
  );
}
