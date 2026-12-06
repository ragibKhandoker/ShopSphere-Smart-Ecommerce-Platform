import { Check, Copy, Gift } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

interface WelcomeCouponProps {
  code: string;
  amount: string;
  note: string;
}

// Ticket-style welcome gift on the register photo panel. The code can be copied in one click.
export default function WelcomeCoupon({ code, amount, note }: WelcomeCouponProps) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      return; // Clipboard blocked: the code is still visible to type by hand.
    }
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="coupon">
      <div className="coupon__value">
        <Gift size={18} aria-hidden="true" />
        <strong>{amount}</strong>
        <span>OFF</span>
      </div>
      <div className="coupon__body">
        <span className="coupon__note">{note}</span>
        <button type="button" className={`coupon__code ${copied ? 'is-copied' : ''}`} onClick={copy} title="Copy code">
          <code>{code}</code>
          {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
          <span className="sr-only" aria-live="polite">
            {copied ? 'Code copied' : 'Copy code'}
          </span>
        </button>
      </div>
    </div>
  );
}
