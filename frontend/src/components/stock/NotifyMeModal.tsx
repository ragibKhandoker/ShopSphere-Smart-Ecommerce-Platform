import { ImageOff, Mail, MailCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ApiError } from '../../api/client.ts';
import { stockNotificationApi } from '../../api/stockNotificationApi.ts';
import type { NotifyProduct } from '../../context/StockNotifyContext.tsx';
import { readApiError } from '../../utils/accountValidation.ts';
import { fixedImg } from '../../utils/image.js';
import FormField from '../auth/FormField.jsx';
import QaDialog from '../questions/QaDialog.tsx';

interface NotifyMeModalProps {
  /** The sold-out product, or null when closed. */
  product: NotifyProduct | null;
  /** The signed-in customer's address; '' for a guest. */
  accountEmail: string;
  onSubscribed: (productId: string, already: boolean, alertsOff: boolean) => void;
  /** It came back while the page was open. */
  onInStock: (productId: string) => void;
  onClose: () => void;
}

/** The same rule as the server's (validators/commonValidator.ts). */
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const emailError = (email: string) => (!email ? 'Enter your email address' : EMAIL_RE.test(email) && email.length <= 254 ? '' : 'Please enter a valid email address');

// "Notify me when available": signed-in customers only confirm, guests type their email.
export default function NotifyMeModal({ product, accountEmail, onSubscribed, onInStock, onClose }: NotifyMeModalProps) {
  // Kept after closing: a guest who wants another product too doesn't type it again.
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [fieldError, setFieldError] = useState('');
  const [error, setError] = useState('');
  const body = useRef<HTMLDivElement>(null);
  const productId = product?.id;

  useEffect(() => {
    setError('');
    setFieldError('');
    // The dialog is open by now (QaDialog's own effect ran first).
    if (productId && !accountEmail) body.current?.querySelector('input')?.focus();
  }, [productId, accountEmail]);

  const submit = async () => {
    if (!product) return;
    const email = accountEmail || typed.trim();
    const problem = emailError(email);
    setFieldError(problem);
    setError('');
    if (problem) return body.current?.querySelector('input')?.focus();
    setBusy(true);
    try {
      const res = await stockNotificationApi.subscribe(product.id, email);
      onSubscribed(product.id, res.alreadySubscribed, res.alertsOff);
    } catch (err) {
      const { message, fields } = readApiError(err);
      if (err instanceof ApiError && err.code === 'PRODUCT_IN_STOCK') onInStock(product.id);
      else if (fields.email) setFieldError(fields.email);
      else setError(message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <QaDialog
      open={Boolean(product)}
      title="Notify me when it’s back"
      submitLabel={busy ? 'Subscribing…' : 'Subscribe'}
      busy={busy}
      error={error}
      onSubmit={submit}
      onClose={onClose}
    >
      <div ref={body} className="notify-modal">
        {product && (
          <div className="notify-modal__product">
            {product.image ? (
              <img {...fixedImg(product.image, 84)} alt="" />
            ) : (
              <span className="notify-modal__noimg" aria-hidden="true">
                <ImageOff size={22} />
              </span>
            )}
            <div>
              {product.brand && <small>{product.brand}</small>}
              <strong>{product.title}</strong>
              <span className="stock-tag stock-tag--out">Out of stock</span>
            </div>
          </div>
        )}
        {accountEmail ? (
          <FormField label="We’ll email you at" type="email" icon={MailCheck} value={accountEmail} readOnly hint="The email address of your account." />
        ) : (
          <FormField
            label="Your email address"
            type="email"
            name="email"
            icon={Mail}
            placeholder="you@example.com"
            autoComplete="email"
            inputMode="email"
            maxLength={254}
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setFieldError('');
            }}
            error={fieldError}
          />
        )}
        <p className="notify-modal__note">We’ll send you one email as soon as this product is available again. Nothing else.</p>
      </div>
    </QaDialog>
  );
}
