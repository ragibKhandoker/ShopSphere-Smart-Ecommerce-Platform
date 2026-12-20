import { Gift } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Coupon } from '../../types/coupon.ts';
import { COUPON_STATE_LABELS, couponAmount, couponTitle, timeLeft } from '../../utils/coupon.ts';
import { formatPrice } from '../../utils/format.js';
import { formatDate } from '../../utils/orderStatus.ts';
import CopyCodeButton from './CopyCodeButton.tsx';

// One coupon as a ticket: the discount on the stub, the code and its conditions on the body.
export default function CouponCard({ coupon }: { coupon: Coupon }) {
  const { code, state, maxDiscount, minPurchase, expiresAt, redeemedAt, redeemedOrderId, redeemedDiscount } = coupon;
  const usable = state === 'active';
  const left = usable ? timeLeft(expiresAt) : '';

  return (
    <article className={`cpn ${usable ? '' : 'cpn--off'}`} aria-label={`Coupon ${code}, ${COUPON_STATE_LABELS[state]}`}>
      <div className="cpn__stub">
        <Gift size={20} aria-hidden="true" />
        <strong>{couponAmount(coupon)}</strong>
        <span>OFF</span>
      </div>

      <div className="cpn__body">
        <header className="cpn__head">
          <div>
            <h3>{couponTitle(coupon)}</h3>
            <p>{coupon.description}</p>
          </div>
          <span className={`cpn-state cpn-state--${state}`}>{COUPON_STATE_LABELS[state]}</span>
        </header>

        <div className="cpn__code">
          <code>{code}</code>
          {usable && <CopyCodeButton code={code} />}
        </div>

        <dl className="cpn__facts">
          {maxDiscount !== null && (
            <div>
              <dt>Maximum discount</dt>
              <dd>{formatPrice(maxDiscount)}</dd>
            </div>
          )}
          <div>
            <dt>Minimum purchase</dt>
            <dd>{minPurchase ? formatPrice(minPurchase) : 'None'}</dd>
          </div>
          <div>
            <dt>{state === 'expired' ? 'Expired on' : 'Valid until'}</dt>
            <dd>
              {formatDate(expiresAt)}
              {left && <small>{left}</small>}
            </dd>
          </div>
          <div>
            <dt>Usage</dt>
            <dd>
              {coupon.usedCount} of {coupon.usageLimit} used
            </dd>
          </div>
        </dl>

        {state === 'used' && redeemedAt && redeemedOrderId && (
          <p className="cpn__used">
            You saved {formatPrice(redeemedDiscount ?? 0)} on {formatDate(redeemedAt)}. <Link to={`/my-orders/${redeemedOrderId}`}>View order</Link>
          </p>
        )}
      </div>
    </article>
  );
}
