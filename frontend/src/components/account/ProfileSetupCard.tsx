import { AlertCircle, ArrowRight, BadgeCheck, Compass, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { useOnboarding } from '../../context/OnboardingContext.tsx';
import useProfileCompletion from '../../hooks/useProfileCompletion.ts';
import type { Address, ProfileFieldKey } from '../../types/account.ts';
import { setupMessage, tourVerb } from '../../utils/onboarding.ts';
import Avatar from './Avatar.tsx';
import ProfileCompletionChecklist from './ProfileCompletionChecklist.tsx';
import ProfileProgressBar from './ProfileProgressBar.tsx';
import ProfileSetupDialog from './ProfileSetupDialog.tsx';

interface ProfileSetupCardProps {
  /** null while they are loading. */
  addresses: Address[] | null;
  onAddressesChange: (addresses: Address[]) => void;
}

// "Complete your profile" on the account overview: how far along the profile is, what is missing, and a dialog for
// each missing part. The numbers come from GET /api/v1/users/profile/completion.
//
// For a new customer it is the welcome card of the onboarding (docs/ONBOARDING.md), with the site tour, until the
// profile and the tour are done or the card is put away. Accounts from before keep the plain card.
export default function ProfileSetupCard({ addresses, onAddressesChange }: ProfileSetupCardProps) {
  const { user } = useAuth();
  const { completion, error, refresh } = useProfileCompletion();
  const onboarding = useOnboarding();
  const [open, setOpen] = useState<ProfileFieldKey | null>(null);
  const { hash } = useLocation();
  const card = useRef<HTMLElement>(null);

  const status = user?.role === 'customer' ? onboarding.status : null;
  const welcome = Boolean(status?.showWidget);
  // Their onboarding is over, or they put the card away: "Setup checklist" in the menu brings it back.
  const hidden = Boolean(status?.startedAt && !status.showWidget);
  const ready = Boolean(completion && !onboarding.loading);

  // "Set Up Profile" in the welcome dialog, and the menu, lead here.
  useEffect(() => {
    if (hash !== '#setup' || !ready || hidden) return;
    card.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    card.current?.focus({ preventScroll: true });
  }, [hash, ready, hidden]);

  if (!user || hidden) return null;

  if (!completion || onboarding.loading) {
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

  const { completionPercentage, isComplete, fields } = completion;
  const done = fields.filter((f) => f.complete).length;
  const next = fields.find((f) => f.required && !f.complete) ?? fields.find((f) => !f.complete);
  const tour = status?.tour;
  const tourLeft = welcome && tour && !tour.completed;

  return (
    <section
      ref={card}
      id="setup"
      tabIndex={-1}
      className={`acc-panel setup-card ${isComplete ? 'is-complete' : ''} ${welcome ? 'setup-card--welcome' : ''}`}
      aria-labelledby="setup-card-title"
    >
      {welcome && (
        <button type="button" className="setup-card__dismiss" onClick={onboarding.hideWidget} aria-label="Hide this checklist">
          <X size={18} />
        </button>
      )}
      <div className="setup-card__head">
        <span className="setup-card__avatar">
          <Avatar user={user} size={60} />
          {isComplete && <BadgeCheck size={24} aria-hidden="true" />}
        </span>
        <div className="setup-card__text">
          <h2 id="setup-card-title">{welcome ? 'Welcome to ShopSphere!' : isComplete ? 'Your profile is complete!' : 'Complete your profile'}</h2>
          <p role="status">
            {welcome
              ? setupMessage(completionPercentage)
              : isComplete
                ? 'Congratulations! Everything we need for your deliveries is there.'
                : completionPercentage >= 60
                  ? 'You’re almost there! Complete your profile to improve your shopping experience.'
                  : 'Complete your profile to enjoy a better shopping experience.'}
          </p>
          {welcome && (
            <p className="setup-card__counts">
              {done} of {fields.length} done · {fields.length - done} left{isComplete && fields.length > done ? ' (optional)' : ''}
            </p>
          )}
        </div>
        <div className="setup-card__actions">
          {tourLeft && (
            <button type="button" className={`btn ${isComplete ? 'btn--primary' : 'btn--ghost'}`} onClick={onboarding.startTour}>
              <Compass size={17} aria-hidden="true" /> {tourVerb(tour)} Site Tour
            </button>
          )}
          {!isComplete && next && (
            <button type="button" className="btn btn--primary" onClick={() => setOpen(next.key)}>
              Complete Profile <ArrowRight size={17} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <ProfileProgressBar percentage={completionPercentage} complete={isComplete} />
      {(!isComplete || welcome) && <ProfileCompletionChecklist fields={fields} onOpen={setOpen} />}

      {open && (
        <ProfileSetupDialog
          field={open}
          defaultAddress={addresses?.find((a) => a.isDefault)}
          onAddressesChange={(list) => {
            onAddressesChange(list);
            refresh();
          }}
          onClose={() => {
            setOpen(null);
            refresh();
            onboarding.refresh();
          }}
        />
      )}
    </section>
  );
}
