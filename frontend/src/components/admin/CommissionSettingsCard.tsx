import { BadgePercent, RefreshCw, Save } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { CommissionSettings } from '../../types/analytics.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';
import AccountPanel from '../account/AccountPanel.tsx';

interface Props {
  settings: CommissionSettings | null;
  error: string;
  onRetry: () => void;
  onSave: (rate: number) => Promise<boolean>;
}

/** Up to 50%, with at most 2 decimals; the server checks the same. Returns the rate or an error message. */
export const parseRate = (text: string): number | string => {
  const t = text.trim();
  if (!/^\d{1,2}(\.\d{1,2})?$/.test(t)) return 'Enter a percentage like 10 or 7.5 (up to 2 decimals).';
  const n = Number(t);
  return n > 50 ? 'The rate can be at most 50%.' : n;
};

// The platform commission (docs/SELLER_ANALYTICS.md): the % of a seller's sales, after coupons and refunds, that
// every new order records as ShopSphere's fee. Orders already placed keep the rate they were placed with.
export default function CommissionSettingsCard({ settings, error, onRetry, onSave }: Props) {
  const [text, setText] = useState('');
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (settings) setText(String(settings.platformRate));
  }, [settings]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const rate = parseRate(text);
    if (typeof rate === 'string') {
      setProblem(rate);
      return;
    }
    setSaving(true);
    if (await onSave(rate)) setProblem('');
    setSaving(false);
  };

  const unchanged = settings !== null && text.trim() === String(settings.platformRate);

  return (
    <AccountPanel
      title={
        <>
          <BadgePercent size={18} aria-hidden="true" className="commission-card__icon" /> Platform commission
        </>
      }
      description="The fee ShopSphere records on each seller’s sales, after coupons and refunds. Sellers see it in their store analytics."
    >
      {error && !settings ? (
        <p className="form-alert" role="alert">
          {error}{' '}
          <button type="button" className="btn btn--ghost btn--sm" onClick={onRetry}>
            <RefreshCw size={14} aria-hidden="true" /> Try again
          </button>
        </p>
      ) : !settings ? (
        <div className="acc-skeleton-lines" aria-hidden="true">
          <span className="skeleton" />
        </div>
      ) : (
        <form className="commission-form" onSubmit={submit} noValidate>
          <label className="pf-field">
            <span className="pf-field__label">Rate for new orders</span>
            <span className="commission-form__input">
              <input
                type="text"
                inputMode="decimal"
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  setProblem('');
                }}
                aria-invalid={!!problem}
                aria-describedby="commission-help"
                maxLength={5}
              />
              <span aria-hidden="true">%</span>
            </span>
            {problem ? (
              <span className="field__error" role="alert">
                {problem}
              </span>
            ) : (
              <span id="commission-help" className="pf-field__hint">
                0 to 50%. {settings.sellersWithOwnRate ? `${settings.sellersWithOwnRate} shop${settings.sellersWithOwnRate === 1 ? ' has its' : 's have their'} own rate, set below. ` : ''}
                Orders already placed keep their rate.
                {settings.updatedAt && ` Last changed ${formatDateTime(settings.updatedAt)}.`}
              </span>
            )}
          </label>
          <button type="submit" className="btn btn--primary btn--sm" disabled={saving || unchanged}>
            <Save size={15} aria-hidden="true" /> {saving ? 'Saving…' : 'Save rate'}
          </button>
        </form>
      )}
    </AccountPanel>
  );
}
