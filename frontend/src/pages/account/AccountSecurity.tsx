import { Check } from 'lucide-react';
import { useState } from 'react';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import ActivityHistory from '../../components/account/ActivityHistory.tsx';
import ChangePasswordForm from '../../components/account/ChangePasswordForm.tsx';
import DeviceList from '../../components/account/DeviceList.tsx';
import SessionList from '../../components/account/SessionList.tsx';
import TwoFactorPanel from '../../components/account/TwoFactorPanel.tsx';

const TIPS = [
  'Use at least 8 characters with upper and lower case letters and a number',
  'Add a symbol to make it even stronger',
  'Don’t reuse a password from another website',
  'Never share your password, including with our support team',
];

// Password & security: change password, two-step sign-in, where the account is signed in, the devices it knows,
// and the account's recent activity (from the audit log).
export default function AccountSecurity() {
  // A password change signs the other devices out, and a first password makes two-step sign-in possible:
  // reload both after one.
  const [passwordKey, setPasswordKey] = useState(0);
  // Signing a device out in one of the two lists changes the other.
  const [sessionsKey, setSessionsKey] = useState(0);
  const [devicesKey, setDevicesKey] = useState(0);

  return (
    <div className="acc-stack">
      <AccountPanel title="Change password" description="Choose a strong password you don’t use anywhere else.">
        <div className="security-grid">
          <ChangePasswordForm onChanged={() => setPasswordKey((k) => k + 1)} />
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

      <TwoFactorPanel reloadKey={passwordKey} />

      <SessionList reloadKey={passwordKey + sessionsKey} onChanged={() => setDevicesKey((k) => k + 1)} />

      <DeviceList reloadKey={passwordKey + devicesKey} onChanged={() => setSessionsKey((k) => k + 1)} />

      <ActivityHistory reloadKey={passwordKey + sessionsKey + devicesKey} />
    </div>
  );
}
