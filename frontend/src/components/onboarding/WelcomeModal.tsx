import { Compass, Store, UserRound, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { useOnboarding } from '../../context/OnboardingContext.tsx';
import type { Coupon } from '../../types/coupon.ts';
import WelcomeCoupons from '../coupon/WelcomeCoupons.tsx';
import WelcomeArt from './WelcomeArt.tsx';

const TEXT = {
  customer: {
    title: 'Welcome to ShopSphere!',
    lead: 'Your shopping journey starts here. Let’s take a quick tour to help you get the most out of ShopSphere.',
    start: 'Start Tour',
    setup: 'Set Up Profile',
    setupAt: '/account#setup',
  },
  seller: {
    title: 'Welcome to ShopSphere Seller Community!',
    lead: 'Ready to grow your online business? Let’s get your store ready for customers.',
    start: 'Start Seller Tour',
    setup: 'Complete Store Profile',
    setupAt: '/seller/shop',
  },
};

/**
 * Greets a new customer at the first sign-in, with the coupons they got, and a seller on the dashboard after the shop
 * was approved. Once: however it is closed, the server remembers it.
 */
export default function WelcomeModal() {
  const { user, welcomeCoupon, referralCoupon, dismissWelcomeCoupon } = useAuth();
  const { status, step, startTour, dismissWelcome } = useOnboarding();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const ref = useRef<HTMLDialogElement>(null);
  const first = useRef<HTMLButtonElement>(null);

  const role = user?.role === 'seller' ? 'seller' : 'customer';
  const coupons = [welcomeCoupon, referralCoupon].filter((c): c is Coupon => Boolean(c));
  // A seller may be in the middle of something when the approval arrives: the dashboard is the place for it.
  const here = role === 'customer' || pathname === '/seller';
  const open = Boolean(user && step === null && here && (status?.showWelcome || coupons.length));

  useEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog || dialog.open) return;
    dialog.showModal();
    // The main choice, not the cross: Enter starts the tour.
    first.current?.focus();
  }, [open]);

  if (!open || !user) return null;
  const text = TEXT[role];
  const firstName = user.name.split(' ')[0];
  const SetupIcon = role === 'seller' ? Store : UserRound;
  const close = () => {
    dismissWelcomeCoupon();
    dismissWelcome();
  };

  return (
    <dialog
      ref={ref}
      className="confirm-dialog welcome"
      aria-labelledby="welcome-title"
      aria-describedby="welcome-lead"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onClick={(e) => e.target === e.currentTarget && close()}
    >
      <div className="welcome__top">
        <WelcomeArt role={role} />
        <button type="button" className="welcome__close" onClick={close} aria-label="Close">
          <X size={18} />
        </button>
      </div>
      <div className="welcome__body">
        <h2 id="welcome-title">{text.title}</h2>
        <p className="welcome__hello">
          {role === 'seller' ? `Congratulations, ${firstName}! ${user.seller?.shopName ?? 'Your shop'} is approved.` : `Hi ${firstName}, good to have you here.`}
        </p>
        <p id="welcome-lead">{text.lead}</p>

        <WelcomeCoupons coupons={coupons} />

        <div className="welcome__actions">
          <button
            type="button"
            className="btn btn--primary"
            ref={first}
            onClick={() => {
              dismissWelcomeCoupon();
              startTour();
            }}
          >
            <Compass size={18} aria-hidden="true" /> {text.start}
          </button>
          <button
            type="button"
            className="btn btn--ghost"
            onClick={() => {
              close();
              navigate(text.setupAt);
            }}
          >
            <SetupIcon size={18} aria-hidden="true" /> {text.setup}
          </button>
          <button type="button" className="welcome__skip" onClick={close}>
            Skip for Now
          </button>
        </div>
      </div>
    </dialog>
  );
}
