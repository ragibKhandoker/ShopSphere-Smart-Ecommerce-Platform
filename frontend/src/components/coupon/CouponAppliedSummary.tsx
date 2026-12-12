import { CheckCircle2, Loader2, X } from 'lucide-react';
import type { CouponQuote } from '../../types/coupon.ts';
import { formatPrice } from '../../utils/format.js';

interface CouponAppliedSummaryProps {
  quote: CouponQuote;
  /** The cart just changed and the discount is being worked out again. */
  checking: boolean;
  disabled?: boolean;
  onRemove: () => void;
}

// Takes the place of the coupon field once a code is applied.
export default function CouponAppliedSummary({ quote, checking, disabled = false, onRemove }: CouponAppliedSummaryProps) {
  return (
    <div className="cpn-applied" role="status">
      {checking ? <Loader2 size={18} className="spin" aria-hidden="true" /> : <CheckCircle2 size={18} aria-hidden="true" />}
      <div>
        <strong>{quote.coupon.code}</strong>
        <small>{checking ? 'Updating your discount…' : `You save ${formatPrice(quote.discount)}`}</small>
      </div>
      <button type="button" onClick={onRemove} disabled={disabled} aria-label={`Remove coupon ${quote.coupon.code}`}>
        <X size={16} />
      </button>
    </div>
  );
}
