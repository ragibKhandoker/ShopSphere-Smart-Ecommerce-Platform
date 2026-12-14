import { Loader2, PartyPopper, X } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { CouponQuote } from '../../types/coupon.ts';
import { formatPrice } from '../../utils/format.js';

interface CouponAppliedSummaryProps {
  quote: CouponQuote;
  /** The cart just changed and the discount is being worked out again. */
  checking: boolean;
  disabled?: boolean;
  /** Off when it wasn't the visitor who applied it just now. */
  takeFocus?: boolean;
  onRemove: () => void;
}

// Takes the place of the coupon field once a code is applied, and the keyboard focus with it.
export default function CouponAppliedSummary({ quote, checking, disabled = false, takeFocus = true, onRemove }: CouponAppliedSummaryProps) {
  const box = useRef<HTMLDivElement>(null);
  const focusFirst = useRef(takeFocus);
  useEffect(() => {
    if (focusFirst.current) box.current?.focus({ preventScroll: true });
  }, []);

  const { code, description } = quote.coupon;
  return (
    <div ref={box} className="cpn-applied" role="status" tabIndex={-1}>
      {checking ? <Loader2 size={20} className="spin" aria-hidden="true" /> : <PartyPopper size={20} aria-hidden="true" />}
      <div>
        <p>
          {checking ? (
            'Updating your discount…'
          ) : (
            <>
              Congratulations! You saved {formatPrice(quote.discount + quote.shippingDiscount)} with <strong>{code}</strong>.
            </>
          )}
        </p>
        {description && <small>{description}</small>}
        <button type="button" onClick={onRemove} disabled={disabled} aria-label={`Remove coupon ${code}`}>
          <X size={14} aria-hidden="true" /> Remove Coupon
        </button>
      </div>
    </div>
  );
}
