import { AlertCircle, ArrowRight, BadgeCheck } from 'lucide-react';
import { useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import useProfileCompletion from '../../hooks/useProfileCompletion.ts';
import type { Address, ProfileFieldKey } from '../../types/account.ts';
import Avatar from './Avatar.tsx';
import ProfileCompletionChecklist from './ProfileCompletionChecklist.tsx';
import ProfileProgressBar from './ProfileProgressBar.tsx';
import ProfileSetupDialog from './ProfileSetupDialog.tsx';

interface ProfileSetupCardProps {
  /** null while they are loading. */
  addresses: Address[] | null;
  onAddressesChange: (addresses: Address[]) => void;
}

// "Complete your profile" on the account overview: how far along the profile is, what is missing,
// and a dialog for each missing part. The numbers come from GET /api/users/profile/completion.
export default function ProfileSetupCard({ addresses, onAddressesChange }: ProfileSetupCardProps) {
  const { user } = useAuth();
  const { completion, error, refresh } = useProfileCompletion();
  const [open, setOpen] = useState<ProfileFieldKey | null>(null);

  if (!user) return null;

  if (!completion) {
    return error ? (
      <section className="acc-panel setup-card setup-card--error" role="alert">
        <AlertCircle size={20} aria-hidden="true" />
        <p>Your profile progress couldn’t be loaded. {error}</p>
        <button type="button" className="btn btn--ghost btn--sm" onClick={refresh}>
          Try again
        </button>
      </section>
    ) : (
      <section className="acc-panel setup-card" aria-busy="true" aria-label="Loading your profile progress">
        <div className="setup-card__head">
          <span className="skeleton setup-card__skeleton-avatar" />
          <div className="acc-skeleton-lines setup-card__text">
            <span className="skeleton" />
            <span className="skeleton" />
          </div>
        </div>
        <span className="skeleton setup-card__skeleton-bar" />
        <div className="setup-list">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <span key={i} className="skeleton setup-card__skeleton-item" />
          ))}
        </div>
      </section>
    );
  }

  const { completionPercentage, isComplete, fields, incompleteFields } = completion;

  return (
    <section className={`acc-panel setup-card ${isComplete ? 'is-complete' : ''}`} aria-labelledby="setup-card-title">
      <div className="setup-card__head">
        <span className="setup-card__avatar">
          <Avatar user={user} size={60} />
          {isComplete && <BadgeCheck size={24} aria-hidden="true" />}
        </span>
        <div className="setup-card__text">
          <h2 id="setup-card-title">{isComplete ? 'Your profile is complete!' : 'Complete your profile'}</h2>
          <p role="status">
            {isComplete
              ? 'Congratulations! Your profile is 100% complete.'
              : completionPercentage >= 60
                ? 'You’re almost there! Complete your profile to improve your shopping experience.'
                : 'Complete your profile to enjoy a better shopping experience.'}
          </p>
        </div>
        {!isComplete && (
          <button type="button" className="btn btn--primary" onClick={() => setOpen(incompleteFields[0])}>
            Continue setup <ArrowRight size={17} aria-hidden="true" />
          </button>
        )}
      </div>

      <ProfileProgressBar percentage={completionPercentage} complete={isComplete} />
      {!isComplete && <ProfileCompletionChecklist fields={fields} onOpen={setOpen} />}

      {open && (
        <ProfileSetupDialog
          field={open}
          defaultAddress={addresses?.find((a) => a.isDefault)}
          onAddressesChange={(next) => {
            onAddressesChange(next);
            refresh();
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}
