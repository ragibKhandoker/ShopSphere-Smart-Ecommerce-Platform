import { AlertCircle, Loader2, TicketPercent } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { Coupon } from '../../types/coupon.ts';
import { couponAmount } from '../../utils/coupon.ts';
import { formatPrice } from '../../utils/format.js';

interface CouponInputProps {
  /** The customer's own coupons that can still be used, offered as one-click suggestions. */
  available: Coupon[];
  subtotal: number;
  checking: boolean;
  error: string;
  disabled?: boolean;
  /** Start in the field: the visitor has just removed another code. */
  autoFocus?: boolean;
  onApply: (code: string) => void;
  onEdit: () => void;
}

// Promo codes and coupons at checkout: type a code, or pick one of your own.
export default function CouponInput({ available, subtotal, checking, error, disabled = false, autoFocus = false, onApply, onEdit }: CouponInputProps) {
  const [code, setCode] = useState('');

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (code.trim()) onApply(code.trim());
  };

  return (
    <div className="cpn-input">
      <form onSubmit={submit}>
        <label htmlFor="coupon-code">Promo code or coupon</label>
        <div className="cpn-input__row">
          <input
            id="coupon-code"
            value={code}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              onEdit();
            }}
            placeholder="Enter your code"
            autoFocus={autoFocus}
            maxLength={40}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'coupon-error' : undefined}
            disabled={disabled}
          />
          <button type="submit" className="btn btn--ghost" disabled={disabled || checking || !code.trim()}>
            {checking && <Loader2 size={16} className="spin" aria-hidden="true" />}
            {checking ? 'Checking…' : 'Apply Coupon'}
          </button>
        </div>
      </form>

      {error && (
        <p id="coupon-error" className="cpn-input__error" role="alert">
          <AlertCircle size={15} aria-hidden="true" /> {error}
        </p>
      )}

      {available.map((c) => {
        const missing = c.minPurchase - subtotal;
        return (
          <button
            key={c.id}
            type="button"
            className="cpn-suggest"
            disabled={disabled || checking || missing > 0}
            onClick={() => {
              setCode(c.code);
              onApply(c.code);
            }}
          >
            <TicketPercent size={18} aria-hidden="true" />
            <span>
              <strong>{couponAmount(c)} off with your {c.category} coupon</strong>
              <small>{missing > 0 ? `Add ${formatPrice(missing)} more to use it` : c.code}</small>
            </span>
            {missing <= 0 && <em>Use</em>}
          </button>
        );
      })}
    </div>
  );
}
