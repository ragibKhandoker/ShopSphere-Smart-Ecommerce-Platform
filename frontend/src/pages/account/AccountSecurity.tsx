import { Check } from 'lucide-react';
import { useState } from 'react';
import AccountPanel from '../../components/account/AccountPanel.tsx';
import ChangePasswordForm from '../../components/account/ChangePasswordForm.tsx';
import SessionList from '../../components/account/SessionList.tsx';

const TIPS = [
  'Use at least 8 characters with upper and lower case letters and a number',
  'Add a symbol to make it even stronger',
  'Don’t reuse a password from another website',
  'Never share your password, including with our support team',
];

// Password & security: change password, and the devices signed in to the account.
export default function AccountSecurity() {
  // A password change signs the other devices out: reload the list after one.
  const [sessionsKey, setSessionsKey] = useState(0);

  return (
    <div className="acc-stack">
      <AccountPanel title="Change password" description="Choose a strong password you don’t use anywhere else.">
        <div className="security-grid">
          <ChangePasswordForm onChanged={() => setSessionsKey((k) => k + 1)} />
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

      <SessionList reloadKey={sessionsKey} />
    </div>
  );
}
