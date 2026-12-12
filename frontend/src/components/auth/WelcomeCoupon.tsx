import { Gift } from 'lucide-react';
import type { WelcomeOffer } from '../../types/coupon.ts';
import { formatPrice } from '../../utils/format.js';

// Ticket-style welcome gift on the register photo panel. Every member gets a code of their own,
// so there is none to show yet.
export default function WelcomeCoupon({ offer }: { offer: WelcomeOffer }) {
  return (
    <div className="coupon">
      <div className="coupon__value">
        <Gift size={18} aria-hidden="true" />
        <strong>{offer.discountPercent}%</strong>
        <span>OFF</span>
      </div>
      <div className="coupon__body">
        <strong className="coupon__title">Your own coupon when you join</strong>
        <span className="coupon__note">
          Up to {formatPrice(offer.maxDiscount)} off
          {offer.minPurchase > 0 && ` an order of ${formatPrice(offer.minPurchase)} or more`}. Valid for {offer.validityDays} days.
        </span>
      </div>
    </div>
  );
}
