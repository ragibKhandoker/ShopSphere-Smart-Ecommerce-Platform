import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useShop } from '../../context/ShopContext.tsx';

// Copies a coupon code and says so in a toast.
export default function CopyCodeButton({ code, className = 'btn btn--primary btn--sm' }: { code: string; className?: string }) {
  const { notify } = useShop();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      // The browser doesn't allow it here: the code is on the screen and can be selected.
      notify('Couldn’t copy automatically. Please select the code and copy it.', { variant: 'warning' });
      return;
    }
    notify(`Coupon code ${code} copied`);
    setCopied(true);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1800);
  };

  return (
    <button type="button" className={className} onClick={copy}>
      {copied ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
      {copied ? 'Copied' : 'Copy code'}
    </button>
  );
}
