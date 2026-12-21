import type { Coupon } from '../../types/coupon.ts';
import { couponAmount } from '../../utils/coupon.ts';
import { formatPrice } from '../../utils/format.js';
import { formatDate } from '../../utils/orderStatus.ts';
import CopyCodeButton from './CopyCodeButton.tsx';

/** In the welcome dialog: the coupon every new customer gets, and the one for joining through a friend's link. */
export default function WelcomeCoupons({ coupons }: { coupons: Coupon[] }) {
  if (!coupons.length) return null;
  return (
    <div className="cpn-welcome">
      {coupons.map((coupon) => (
        <div key={coupon.id} className="cpn-welcome__ticket">
          <small>{coupon.referralRole ? 'For joining through a friend' : 'Your welcome gift'}</small>
          <div>
            <strong>{couponAmount(coupon)} OFF</strong>
            <code>{coupon.code}</code>
            <CopyCodeButton code={coupon.code} className="btn btn--ghost btn--sm" />
          </div>
          <small>
            {coupon.maxDiscount !== null && `Up to ${formatPrice(coupon.maxDiscount)} off. `}
            {coupon.minPurchase > 0 && `For orders of ${formatPrice(coupon.minPurchase)} or more. `}
            Until {formatDate(coupon.expiresAt)}.
          </small>
        </div>
      ))}
      <p className="cpn-welcome__terms">{coupons.length > 1 ? 'One coupon per order. Both are' : 'It’s'} also in your email and under My coupons.</p>
    </div>
  );
}
