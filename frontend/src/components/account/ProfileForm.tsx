import { BadgeCheck, Pencil } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import useProfileCompletion from '../../hooks/useProfileCompletion.ts';
import type { User } from '../../types/account.ts';
import AccountPanel from './AccountPanel.tsx';
import ProfileEditForm from './ProfileEditForm.tsx';
import ProfilePhotoPicker from './ProfilePhotoPicker.tsx';
import ProfileProgressBar from './ProfileProgressBar.tsx';
import ProfileSetupDialog from './ProfileSetupDialog.tsx';

const longDate = (value: string) =>
  new Date(value).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

export const memberSinceText = (u: User) => longDate(u.createdAt);

/** How complete the profile is, for shoppers and sellers (an admin profile has no setup). */
function Progress() {
  const { completion } = useProfileCompletion();
  return (
    completion && (
      <div className="profile-progress">
        <ProfileProgressBar percentage={completion.completionPercentage} complete={completion.isComplete} />
      </div>
    )
  );
}

// Profile information: photo on the left (uploaded on its own), details on the right with an
// Edit button that turns them into a form (ProfileEditForm).
export default function ProfileForm() {
  const { user } = useAuth();
  const [editing, setEditing] = useState(false);
  const [verifying, setVerifying] = useState(false);

  if (!user) return null;

  const emailState = user.emailVerified ? (
    <span className="email-state is-verified">
      <BadgeCheck size={14} aria-hidden="true" /> Verified
    </span>
  ) : (
    <button type="button" className="email-state" onClick={() => setVerifying(true)}>
      Not verified · Verify now
    </button>
  );

  const rows: { label: string; value: string; empty?: string; extra?: ReactNode }[] = [
    { label: 'Full name', value: user.name },
    { label: 'Email address', value: user.email, extra: emailState },
    { label: 'Mobile number', value: user.phone, empty: 'Not added yet' },
    { label: 'Date of birth', value: user.dateOfBirth && longDate(user.dateOfBirth), empty: 'Not added yet' },
    { label: 'Account type', value: user.role === 'admin' ? 'Administrator' : user.role === 'seller' ? 'Seller' : 'Customer' },
    { label: 'Member since', value: memberSinceText(user) },
  ];

  return (
    <AccountPanel
      title="Profile information"
      description={
        user.role === 'admin'
          ? 'Your name, photo and contact details as the store’s administrator.'
          : 'Your name and contact details, used for orders and delivery updates.'
      }
      action={
        !editing && (
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setEditing(true)}>
            <Pencil size={15} /> Edit profile
          </button>
        )
      }
    >
      {user.role !== 'admin' && <Progress />}
      <div className="profile-view">
        <ProfilePhotoPicker />
        {!editing ? (
          <dl className="info-list">
            {rows.map((r) => (
              <div key={r.label}>
                <dt>{r.label}</dt>
                <dd className={r.value ? '' : 'is-missing'}>
                  {r.value || r.empty} {r.extra}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <ProfileEditForm onSaved={() => setEditing(false)} onCancel={() => setEditing(false)} />
        )}
      </div>

      {verifying && <ProfileSetupDialog field="email" onClose={() => setVerifying(false)} />}
    </AccountPanel>
  );
}
