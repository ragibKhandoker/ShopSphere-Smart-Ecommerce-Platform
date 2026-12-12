import { Gift, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { couponAmount } from '../../utils/coupon.ts';
import { formatPrice } from '../../utils/format.js';
import { formatDate } from '../../utils/orderStatus.ts';
import CopyCodeButton from './CopyCodeButton.tsx';

// Shown once, right after a new customer's account is created: here is your coupon.
export default function WelcomeCouponNotification() {
  const { user, welcomeCoupon: coupon, dismissWelcomeCoupon } = useAuth();
  const ref = useRef<HTMLDialogElement>(null);
  const open = Boolean(user && coupon);

  useEffect(() => {
    const dialog = ref.current;
    if (open && dialog && !dialog.open) dialog.showModal();
  }, [open]);

  if (!user || !coupon) return null;

  return (
    <dialog
      ref={ref}
      className="confirm-dialog cpn-welcome"
      aria-labelledby="welcome-coupon-title"
      onClose={dismissWelcomeCoupon}
      onClick={(e) => e.target === e.currentTarget && dismissWelcomeCoupon()}
    >
      <div className="confirm-dialog__box">
        <button type="button" className="wish-prompt__close" onClick={dismissWelcomeCoupon} aria-label="Close">
          <X size={18} />
        </button>
        <span className="cpn-welcome__icon" aria-hidden="true">
          <Gift size={26} />
        </span>
        <h2 id="welcome-coupon-title">Welcome to ShopSphere, {user.name.split(' ')[0]}!</h2>
        <p>Your account is ready, and here is a gift to start with.</p>

        <div className="cpn-welcome__ticket">
          <strong>{couponAmount(coupon)} OFF</strong>
          <code>{coupon.code}</code>
          <CopyCodeButton code={coupon.code} className="btn btn--ghost btn--sm" />
        </div>
        <p className="cpn-welcome__terms">
          {coupon.maxDiscount !== null && `Up to ${formatPrice(coupon.maxDiscount)} off. `}
          {coupon.minPurchase > 0 && `For orders of ${formatPrice(coupon.minPurchase)} or more. `}
          Valid until {formatDate(coupon.expiresAt)}. It’s also in your email and under My coupons.
        </p>

        <div className="wish-prompt__actions">
          <Link to="/shop" className="btn btn--primary" onClick={dismissWelcomeCoupon}>
            Start shopping
          </Link>
          <Link to="/account/coupons" className="btn btn--ghost" onClick={dismissWelcomeCoupon}>
            My coupons
          </Link>
        </div>
      </div>
    </dialog>
  );
}
