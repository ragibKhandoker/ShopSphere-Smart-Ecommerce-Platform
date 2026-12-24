import { ArrowRight, BadgeCheck, Building2, Compass, FileText, ImagePlus, MapPin, PackagePlus, Phone, ShieldCheck, Store, X, type LucideIcon } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { useOnboarding } from '../../context/OnboardingContext.tsx';
import type { StoreTaskKey } from '../../types/onboarding.ts';
import { setupMessage, tourVerb } from '../../utils/onboarding.ts';
import ProfileProgressBar from '../account/ProfileProgressBar.tsx';
import SetupItem, { type SetupAction } from '../onboarding/SetupItem.tsx';

interface TaskText {
  icon: LucideIcon;
  label: string;
  why: string;
  action?: SetupAction;
}

const SHOP = '/seller/shop';
const TASKS: Record<StoreTaskKey, TaskText> = {
  storeName: { icon: Store, label: 'Store name', why: 'What customers see on your products.', action: { label: 'Edit', to: SHOP } },
  businessInformation: { icon: Building2, label: 'Business information', why: 'Individual seller or registered business.', action: { label: 'Edit', to: SHOP } },
  sellerVerification: { icon: ShieldCheck, label: 'Seller verification', why: 'Our team reviews every new shop.' },
  firstProduct: { icon: PackagePlus, label: 'First product', why: 'Photos, a price and stock.', action: { label: 'Add', to: '/seller/products/new' } },
  storeLogo: { icon: ImagePlus, label: 'Store logo', why: 'Makes your shop easy to recognise.', action: { label: 'Add', to: SHOP } },
  storeDescription: { icon: FileText, label: 'Store description', why: 'Tell customers what you sell.', action: { label: 'Add', to: SHOP } },
  contactInformation: { icon: Phone, label: 'Contact information', why: 'An email address or phone number for customers.', action: { label: 'Add', to: SHOP } },
  storeSettings: { icon: MapPin, label: 'Store settings', why: 'Your location and main category.', action: { label: 'Set', to: SHOP } },
};

interface StoreSetupCardProps {
  /** null while the shop's numbers are loading. */
  products: { listed: number; live: number } | null;
}

// "Get Your Store Ready!" on the Seller Center overview, for sellers who joined with the onboarding
// (docs/ONBOARDING.md). What is done comes from the server, from the shop's own data.
export default function StoreSetupCard({ products }: StoreSetupCardProps) {
  const { user } = useAuth();
  const { status, startTour, hideWidget } = useOnboarding();
  const { hash } = useLocation();
  const card = useRef<HTMLElement>(null);
  const show = Boolean(status?.role === 'seller' && status.showWidget);

  useEffect(() => {
    if (hash !== '#setup' || !show) return;
    card.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
    card.current?.focus({ preventScroll: true });
  }, [hash, show]);

  if (!show || !status || !user) return null;
  const { setup, tour } = status;
  const approved = user.seller?.status === 'approved';
  const left = setup.tasks.filter((t) => !t.complete);
  const requiredLeft = left.filter((t) => t.required).length;

  const actionOf = (key: StoreTaskKey, complete: boolean): SetupAction | undefined => {
    const { action } = TASKS[key];
    if (key === 'firstProduct' && !approved) return undefined;
    if (complete) return key === 'firstProduct' ? { label: 'View', to: '/seller/products' } : action && { ...action, label: 'Edit' };
    return action;
  };
  // Where the first thing that can be done now is done: required ones first.
  const next = [...left.filter((t) => t.required), ...left.filter((t) => !t.required)]
    .map((t) => actionOf(t.key as StoreTaskKey, false))
    .find((a) => a?.to);
  const noteOf = (key: StoreTaskKey) => {
    if (key === 'sellerVerification' && !user.seller) return 'Starts when you save your shop’s name and details.';
    if (key === 'sellerVerification') return user.seller?.status === 'rejected' ? 'Not approved: see the reason above.' : 'Waiting for our team’s review.';
    if (key === 'firstProduct' && !approved) return 'Opens as soon as your shop is approved.';
    return TASKS[key].why;
  };

  return (
    <section ref={card} id="setup" tabIndex={-1} className={`acc-panel setup-card setup-card--welcome ${setup.isComplete ? 'is-complete' : ''}`} aria-labelledby="store-setup-title">
      <button type="button" className="setup-card__dismiss" onClick={hideWidget} aria-label="Hide this checklist">
        <X size={18} />
      </button>
      <div className="setup-card__head">
        <span className="setup-card__badge" aria-hidden="true">
          {setup.isComplete ? <BadgeCheck size={28} /> : <Store size={28} />}
        </span>
        <div className="setup-card__text">
          <h2 id="store-setup-title">Get Your Store Ready!</h2>
          <p role="status">{setupMessage(setup.percentage, 'store')}</p>
          <p className="setup-card__counts">
            {left.length ? `${left.length} ${left.length === 1 ? 'task' : 'tasks'} left${requiredLeft ? `, ${requiredLeft} required` : ', all optional'}` : 'Every task is done'}
            {products && ` · ${products.listed} ${products.listed === 1 ? 'product' : 'products'} listed, ${products.live} live`}
          </p>
        </div>
        <div className="setup-card__actions">
          {!tour.completed && (
            <button type="button" className="btn btn--ghost" onClick={startTour}>
              <Compass size={17} aria-hidden="true" /> {tourVerb(tour)} Seller Tour
            </button>
          )}
          {next && (
            <Link to={next.to ?? SHOP} className="btn btn--primary">
              Complete Store Setup <ArrowRight size={17} aria-hidden="true" />
            </Link>
          )}
        </div>
      </div>
      <ProfileProgressBar percentage={setup.percentage} complete={setup.isComplete} label="Store setup" />
      <ul className="setup-list" aria-label="Store setup checklist">
        {setup.tasks.map((t) => (
          <SetupItem
            key={t.key}
            icon={TASKS[t.key as StoreTaskKey].icon}
            label={TASKS[t.key as StoreTaskKey].label}
            note={noteOf(t.key as StoreTaskKey)}
            complete={t.complete}
            required={t.required}
            gain={t.gain}
            action={actionOf(t.key as StoreTaskKey, t.complete)}
          />
        ))}
      </ul>
    </section>
  );
}
