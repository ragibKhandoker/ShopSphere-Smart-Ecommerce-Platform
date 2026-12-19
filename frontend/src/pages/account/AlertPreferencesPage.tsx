import { AlertCircle, Bell, Boxes, Info, Mail, TrendingDown, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { alertPreferencesApi } from '../../api/alertPreferencesApi.ts';
import AccountPanel, { EmptyState } from '../../components/account/AccountPanel.tsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { NotificationPreferences } from '../../types/customerAlert.ts';
import { readApiError } from '../../utils/accountValidation.ts';

type Setting = keyof NotificationPreferences;

const GROUPS: { title: string; settings: { name: Setting; label: string; text: string; icon: LucideIcon }[] }[] = [
  {
    title: 'What we tell you about',
    settings: [
      { name: 'priceDrop', label: 'Price-drop alerts', text: 'Something in your cart or wishlist gets cheaper, also when a flash sale starts.', icon: TrendingDown },
      { name: 'lowStock', label: 'Low-stock alerts', text: 'Something in your cart or wishlist is almost sold out.', icon: Boxes },
    ],
  },
  {
    title: 'How we tell you',
    settings: [
      { name: 'inApp', label: 'In-app notifications', text: 'In the bell at the top and in your notifications.', icon: Bell },
      { name: 'email', label: 'Email notifications', text: 'To the email address of your account.', icon: Mail },
    ],
  },
];

// /account/alert-preferences: price-drop and low-stock alerts about the cart and the wishlist
// (docs/CUSTOMER_ALERTS.md). Each switch is saved at once.
export default function AlertPreferencesPage() {
  const { user } = useAuth();
  const { notify } = useShop();
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState<Setting | null>(null);
  const busy = useRef(false);

  useEffect(() => {
    document.title = 'Alert preferences | ShopSphere';
    return () => {
      document.title = 'ShopSphere | Online Shopping in Bangladesh';
    };
  }, []);

  const load = useCallback(() => {
    setError('');
    alertPreferencesApi
      .get()
      .then((res) => setPrefs(res.preferences))
      .catch((err) => setError(readApiError(err).message));
  }, []);
  useEffect(load, [load]);

  const toggle = async (name: Setting) => {
    if (!prefs || busy.current) return;
    busy.current = true;
    const value = !prefs[name];
    setSaving(name);
    // It moves at once, and back again if the server refuses.
    setPrefs({ ...prefs, [name]: value });
    try {
      const res = await alertPreferencesApi.save({ [name]: value });
      setPrefs(res.preferences);
      notify(res.message);
    } catch (err) {
      setPrefs(prefs);
      notify(readApiError(err).message, { title: 'Couldn’t save it', variant: 'info' });
    } finally {
      busy.current = false;
      setSaving(null);
    }
  };

  const silent = prefs && ((!prefs.inApp && !prefs.email) || (!prefs.priceDrop && !prefs.lowStock));

  return (
    <AccountPanel title="Alert preferences" description="Alerts about the products in your cart and wishlist.">
      {error ? (
        <EmptyState
          icon={<AlertCircle size={26} />}
          title="Couldn’t load your preferences"
          action={
            <button type="button" className="btn btn--ghost" onClick={load}>
              Try again
            </button>
          }
        >
          {error}
        </EmptyState>
      ) : !prefs ? (
        <div className="so-skeleton" aria-busy="true" aria-label="Loading your alert preferences">
          {[0, 1, 2, 3].map((i) => (
            <span key={i} className="skeleton" />
          ))}
        </div>
      ) : (
        <div className="alert-prefs">
          {GROUPS.map(({ title, settings }) => (
            <section key={title}>
              <h3>{title}</h3>
              <ul>
                {settings.map(({ name, label, text, icon: Icon }) => (
                  <li key={name}>
                    <span className={`alert-prefs__icon ${prefs[name] ? 'is-on' : ''}`} aria-hidden="true">
                      <Icon size={20} />
                    </span>
                    <div>
                      <strong id={`pref-${name}`}>{label}</strong>
                      <p id={`pref-${name}-text`}>
                        {text}
                        {name === 'email' && user?.email && <span className="alert-prefs__email"> {user.email}</span>}
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={prefs[name]}
                      aria-labelledby={`pref-${name}`}
                      aria-describedby={`pref-${name}-text`}
                      aria-busy={saving === name}
                      className="switch-btn"
                      onClick={() => toggle(name)}
                    >
                      <span className="switch-btn__track" aria-hidden="true" />
                      {prefs[name] ? 'On' : 'Off'}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {silent && (
            <p className="alert-prefs__note is-warn" role="status">
              <AlertCircle size={16} aria-hidden="true" /> You won’t get any alerts about your cart and wishlist with these settings.
            </p>
          )}
          <p className="alert-prefs__note">
            <Info size={16} aria-hidden="true" />
            <span>
              Messages about your orders and the security of your account always reach you. Emails for sold-out products you asked about are under{' '}
              <Link to="/account/stock-notifications">Stock notifications</Link>.
            </span>
          </p>
        </div>
      )}
    </AccountPanel>
  );
}
