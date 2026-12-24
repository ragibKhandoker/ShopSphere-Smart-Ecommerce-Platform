import { AlertCircle, Loader2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { couponApi } from '../../api/couponApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import type { WelcomeCouponSettings, WelcomeOffer } from '../../types/coupon.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import AccountPanel from '../account/AccountPanel.tsx';

const FIELDS: { name: keyof WelcomeOffer; label: string; hint: string }[] = [
  { name: 'discountPercent', label: 'Discount (%)', hint: 'Taken off the price of the products' },
  { name: 'maxDiscount', label: 'Maximum discount (৳)', hint: 'The most one coupon can take off' },
  { name: 'minPurchase', label: 'Minimum purchase (৳)', hint: 'Before delivery. 0 for none' },
  { name: 'validityDays', label: 'Valid for (days)', hint: 'Counted from the sign-up' },
];

type Values = Record<keyof WelcomeOffer, string> & { enabled: boolean };
const toValues = (s: WelcomeCouponSettings): Values => ({
  enabled: s.enabled,
  discountPercent: String(s.discountPercent),
  maxDiscount: String(s.maxDiscount),
  minPurchase: String(s.minPurchase),
  validityDays: String(s.validityDays),
});

// The rules for the coupons that new members get. Checked again by the server.
export default function WelcomeCouponSettingsForm() {
  const { notify } = useShop();
  const [saved, setSaved] = useState<Values | null>(null);
  const [values, setValues] = useState<Values | null>(null);
  const [loadError, setLoadError] = useState('');
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [busy, setBusy] = useState(false);

  const load = () => {
    setLoadError('');
    couponApi
      .settings()
      .then(({ settings }) => {
        setSaved(toValues(settings));
        setValues(toValues(settings));
      })
      .catch((err) => setLoadError(readApiError(err).message));
  };
  useEffect(load, []);

  const changed = JSON.stringify(values) !== JSON.stringify(saved);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!values) return;
    setBusy(true);
    setErrors({});
    // An empty field is sent as null, which the server reports at that field.
    const number = (s: string) => (s.trim() === '' ? null : Number(s)) as number;
    try {
      const res = await couponApi.saveSettings({
        enabled: values.enabled,
        discountPercent: number(values.discountPercent),
        maxDiscount: number(values.maxDiscount),
        minPurchase: number(values.minPurchase),
        validityDays: number(values.validityDays),
      });
      setSaved(toValues(res.settings));
      setValues(toValues(res.settings));
      notify('New members will get coupons with these rules.', { title: 'Settings saved' });
    } catch (err) {
      const { message, fields } = readApiError(err);
      setErrors(fields);
      if (!Object.keys(fields).length) notify(message, { title: 'Couldn’t save the settings', variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AccountPanel title="Welcome coupon" description="What every new member gets. Coupons already given out keep their rules.">
      {loadError ? (
        <p className="form-alert form-alert--tight" role="alert">
          <AlertCircle size={18} /> {loadError}
          <button type="button" className="acc-link" onClick={load}>
            Try again
          </button>
        </p>
      ) : !values ? (
        <div className="acc-skeleton-lines" aria-busy="true">
          <span className="skeleton" />
          <span className="skeleton" />
        </div>
      ) : (
        <form className="cpn-settings" onSubmit={submit} noValidate>
          <label className="pf-toggle">
            <input
              type="checkbox"
              checked={values.enabled}
              disabled={busy}
              onChange={(e) => setValues({ ...values, enabled: e.target.checked })}
            />
            <span>
              <b>Give new members a coupon</b>
              <small>When off, they get the welcome email without a coupon.</small>
            </span>
          </label>

          <div className="cpn-settings__fields">
            {FIELDS.map(({ name, label, hint }) => (
              <label key={name} className={`pf-field ${errors[name] ? 'pf-field--error' : ''}`}>
                <span className="pf-field__label">{label}</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  value={values[name]}
                  disabled={busy}
                  aria-invalid={Boolean(errors[name])}
                  onChange={(e) => {
                    setValues({ ...values, [name]: e.target.value });
                    setErrors({ ...errors, [name]: undefined });
                  }}
                />
                {errors[name] ? (
                  <span className="field__error" role="alert">
                    {errors[name]}
                  </span>
                ) : (
                  <span className="pf-field__hint">{hint}</span>
                )}
              </label>
            ))}
          </div>

          <div className="cpn-settings__actions">
            <button type="button" className="btn btn--ghost" disabled={busy || !changed} onClick={() => { setValues(saved); setErrors({}); }}>
              Undo changes
            </button>
            <button type="submit" className="btn btn--primary" disabled={busy || !changed}>
              {busy && <Loader2 size={16} className="spin" />} Save settings
            </button>
          </div>
        </form>
      )}
    </AccountPanel>
  );
}
