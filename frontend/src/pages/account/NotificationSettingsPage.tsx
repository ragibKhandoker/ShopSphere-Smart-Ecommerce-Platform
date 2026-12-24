import { AlertCircle, Bell, BellOff, Info, Loader2, Mail, MailX, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { notificationPreferencesApi } from '../../api/notificationPreferencesApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import PushNotificationSettings from '../../components/notifications/PushNotificationSettings.tsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { NotificationChannel, NotificationPreferenceCategory, NotificationPreferences, UpdateNotificationPreferencesRequest } from '../../types/notification.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { bulkChanges, SELLING, SETTINGS, SHOPPING, valuesOf, withChanges } from '../../utils/notificationSettings.ts';

const CHANNELS: { name: NotificationChannel; label: string; icon: LucideIcon; offIcon: LucideIcon }[] = [
  { name: 'inApp', label: 'In-app', icon: Bell, offIcon: BellOff },
  { name: 'email', label: 'Email', icon: Mail, offIcon: MailX },
];

const switchesOf = (changes: UpdateNotificationPreferencesRequest) =>
  Object.entries(changes).flatMap(([category, channels]) => Object.keys(channels).map((channel) => `${category}.${channel}`));

// /settings/notifications: for every kind of news, whether it comes on the site, by email, both or not at all
// (docs/NOTIFICATION_PREFERENCES.md). Each switch is saved at once.
export default function NotificationSettingsPage() {
  const { user } = useAuth();
  const { notify } = useShop();
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);
  const [error, setError] = useState('');
  /** Switches being saved, as "category.channel". */
  const [saving, setSaving] = useState<string[]>([]);
  const busy = useRef(new Set<string>());

  useEffect(() => {
    document.title = 'Notification settings | ShopSphere';
    return () => {
      document.title = 'ShopSphere | Online Shopping in Bangladesh';
    };
  }, []);

  const load = useCallback(() => {
    setError('');
    notificationPreferencesApi
      .get()
      .then((res) => setPrefs(res.preferences))
      .catch((err) => setError(readApiError(err).message));
  }, []);
  useEffect(load, [load]);

  const save = async (changes: UpdateNotificationPreferencesRequest, message: string) => {
    const switches = switchesOf(changes);
    if (!prefs || switches.some((s) => busy.current.has(s))) return;
    switches.forEach((s) => busy.current.add(s));
    setSaving([...busy.current]);
    const before = valuesOf(prefs, changes);
    // They move at once, and back again if the server refuses. Others may be saving meanwhile: only these change.
    setPrefs((p) => p && withChanges(p, changes));
    try {
      const { preferences } = await notificationPreferencesApi.save(changes);
      setPrefs((p) => p && withChanges(p, valuesOf(preferences, changes)));
      notify(message);
    } catch (err) {
      setPrefs((p) => p && withChanges(p, before));
      notify(readApiError(err).message, { title: 'Couldn’t save it', variant: 'error' });
    } finally {
      switches.forEach((s) => busy.current.delete(s));
      setSaving([...busy.current]);
    }
  };

  const toggle = (category: NotificationPreferenceCategory, channel: NotificationChannel) => {
    const on = !prefs![category]![channel];
    const by = channel === 'email' ? 'by email' : 'on the site';
    save({ [category]: { [channel]: on } }, `${SETTINGS[category].label} ${by}: ${on ? 'on' : 'off'}`);
  };

  const shown = (categories: NotificationPreferenceCategory[]) => categories.filter((c) => prefs?.[c]);
  const sections = [
    { id: 'shop', title: 'Your shop', text: 'What you hear as a seller.', categories: shown(SELLING) },
    { id: 'shopping', title: user?.role === 'seller' ? 'Your own shopping and account' : 'Shopping and account', text: 'What you hear as a customer.', categories: shown(SHOPPING) },
  ].filter((s) => s.categories.length);

  return (
    <AccountPanel
      className="nset"
      title="Notification settings"
      description="Choose what we tell you about, and how. The two ways are independent: switching one off never changes the other."
      action={
        saving.length > 0 && (
          <span className="nset__saving">
            <Loader2 size={15} className="spin" aria-hidden="true" /> Saving…
          </span>
        )
      }
    >
      <PushNotificationSettings />

      {error ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load your settings"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !prefs ? (
        <div className="nset__skeleton" aria-busy="true" aria-label="Loading your notification settings">
          {Array.from({ length: 7 }, (_, i) => (
            <span key={i} className="skeleton" />
          ))}
        </div>
      ) : (
        <>
          <div className="nset__bulk">
            {CHANNELS.map(({ name, label, icon: Icon, offIcon: OffIcon }) => {
              const all = bulkChanges(prefs, name, true);
              const none = bulkChanges(prefs, name, false);
              const wait = saving.length > 0;
              return (
                <section key={name} aria-label={`All ${label.toLowerCase()} notifications`}>
                  <span className="nset__icon is-on" aria-hidden="true">
                    <Icon size={20} />
                  </span>
                  <div>
                    <strong>{label} notifications</strong>
                    <p>{name === 'email' ? <span className="nset__email">{user?.email}</span> : 'The bell at the top and your notifications page'}</p>
                  </div>
                  <div className="nset__bulk-actions">
                    <button type="button" className="btn btn--ghost btn--sm" disabled={wait || !all} onClick={() => all && save(all, `All ${label.toLowerCase()} notifications are on`)}>
                      <Icon size={15} aria-hidden="true" /> Enable all
                    </button>
                    <button type="button" className="btn btn--ghost btn--sm" disabled={wait || !none} onClick={() => none && save(none, `${label} notifications are off, except security alerts`)}>
                      <OffIcon size={15} aria-hidden="true" /> Disable all
                    </button>
                  </div>
                </section>
              );
            })}
          </div>

          {sections.map(({ id, title, text, categories }) => (
            <section key={id} className="nset__group" aria-labelledby={`nset-${id}`}>
              <header>
                <div>
                  <h3 id={`nset-${id}`}>{title}</h3>
                  <p>{text}</p>
                </div>
                {CHANNELS.map((c) => (
                  <span key={c.name} className="nset__column" aria-hidden="true">
                    {c.label}
                  </span>
                ))}
              </header>
              <ul>
                {categories.map((category) => {
                  const { label, text: about, icon: Icon } = SETTINGS[category];
                  const now = prefs[category]!;
                  return (
                    <li key={category}>
                      <span className={`nset__icon ${now.inApp || now.email ? 'is-on' : ''}`} aria-hidden="true">
                        <Icon size={20} />
                      </span>
                      <div className="nset__about">
                        <strong id={`nset-${category}`}>{label}</strong>
                        <p id={`nset-${category}-text`}>{about}</p>
                        {category === 'securityAlerts' && (
                          <p className="nset__always">Always sent: changes to your password, email address or way of signing in, and paused sign-ins.</p>
                        )}
                      </div>
                      {CHANNELS.map((channel) => {
                        const key = `${category}.${channel.name}`;
                        const waiting = saving.includes(key);
                        return (
                          <button
                            key={key}
                            type="button"
                            role="switch"
                            aria-checked={now[channel.name]}
                            aria-label={`${label}: ${channel.label}`}
                            aria-describedby={`nset-${category}-text`}
                            aria-busy={waiting}
                            disabled={waiting}
                            className="switch-btn"
                            onClick={() => toggle(category, channel.name)}
                          >
                            <span className="switch-btn__track" aria-hidden="true" />
                            <span className="nset__channel">{channel.label}</span>
                          </button>
                        );
                      })}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}

          <p className="nset__note">
            <Info size={16} aria-hidden="true" />
            <span>
              Verification codes, copies of your data and messages about closing your account always reach you. The products you are waiting for are under{' '}
              <Link to="/account/stock-notifications">Stock notifications</Link>.
            </span>
          </p>
        </>
      )}
    </AccountPanel>
  );
}
