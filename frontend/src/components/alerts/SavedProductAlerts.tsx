import { Flame, TrendingDown } from 'lucide-react';
import type { PriceDrop } from '../../types/customerAlert.ts';
import { formatPrice } from '../../utils/format.js';

interface SavedProductAlertsProps {
  price: number;
  priceDrop: PriceDrop | null;
  /** How many are left when that is few, otherwise null. */
  left: number | null;
  className?: string;
}

/** "Price Dropped!" and "Only 3 Left!" for a product in the cart or the wishlist. Nothing when neither applies. */
export default function SavedProductAlerts({ price, priceDrop, left, className = '' }: SavedProductAlertsProps) {
  if (!priceDrop && left === null) return null;
  return (
    <div className={`saved-alerts ${className}`}>
      {priceDrop && (
        <span className="saved-alerts__tag saved-alerts__tag--drop">
          <TrendingDown size={13} aria-hidden="true" /> Price Dropped!
        </span>
      )}
      {left !== null && (
        <span className="saved-alerts__tag saved-alerts__tag--low">
          <Flame size={13} aria-hidden="true" /> Only {left} Left!
        </span>
      )}
      {priceDrop && (
        <p className="saved-alerts__was">
          <span className="sr-only">Before: </span>
          <del>{formatPrice(priceDrop.previousPrice)}</del>
          <span className="sr-only">, now: </span>
          <strong>{formatPrice(price)}</strong>
          <em>−{priceDrop.discountPercentage}%</em>
        </p>
      )}
    </div>
  );
}
