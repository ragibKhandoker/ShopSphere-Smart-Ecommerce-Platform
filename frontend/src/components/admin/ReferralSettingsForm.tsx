import { AlertCircle, Loader2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { referralApi } from '../../api/referralApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import type { ReferralReward, ReferralSettings } from '../../types/referral.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import AccountPanel from '../account/AccountPanel.tsx';

const NUMBERS = ['dailyInviteLimit', 'invitesPerEmail', 'inviteWindowDays', 'attributionDays', 'minQualifyingPurchase', 'couponValidityDays'] as const;
type NumberName = (typeof NUMBERS)[number];
const SIDES = ['referrerReward', 'friendReward'] as const;
type Side = (typeof SIDES)[number];

const LIMITS: [NumberName, string, string][] = [
  ['dailyInviteLimit', 'Invitations per customer per day', 'Counted from midnight, Bangladesh time'],
  ['invitesPerEmail', 'Invitations to one address', 'From all customers together'],
  ['inviteWindowDays', 'Within (days)', 'The period for the limit on the left'],
  ['attributionDays', 'Link valid for (days)', 'How long an invitation and an opened link count'],
];

/** As typed; turned into numbers when saving. */
interface RewardValues {
  type: ReferralReward['type'];
  value: string;
  maxDiscount: string;
  minPurchase: string;
}
type Values = Record<NumberName, string> & Record<Side, RewardValues> & Pick<ReferralSettings, 'enabled' | 'qualifyingStatus'>;

const rewardValues = (r: ReferralReward): RewardValues => ({ type: r.type, value: String(r.value), maxDiscount: r.maxDiscount === null ? '' : String(r.maxDiscount), minPurchase: String(r.minPurchase) });
const toValues = (s: ReferralSettings): Values => ({
  enabled: s.enabled,
  qualifyingStatus: s.qualifyingStatus,
  ...(Object.fromEntries(NUMBERS.map((n) => [n, String(s[n])])) as Record<NumberName, string>),
  referrerReward: rewardValues(s.referrerReward),
  friendReward: rewardValues(s.friendReward),
});

// An empty field is sent as null, which the server reports at that field.
const number = (text: string) => (text.trim() === '' ? null : Number(text)) as number;
const rewardOf = (r: RewardValues): ReferralReward => ({ type: r.type, value: number(r.value), maxDiscount: r.type === 'fixed' ? null : number(r.maxDiscount), minPurchase: number(r.minPurchase) });
const toSettings = (v: Values): ReferralSettings => ({
  enabled: v.enabled,
  qualifyingStatus: v.qualifyingStatus,
  ...(Object.fromEntries(NUMBERS.map((n) => [n, number(v[n])])) as Record<NumberName, number>),
  referrerReward: rewardOf(v.referrerReward),
  friendReward: rewardOf(v.friendReward),
});

interface NumberFieldProps {
  label: string;
  hint: string;
  value: string;
  error?: string;
  disabled: boolean;
  onChange: (value: string) => void;
}
function NumberField({ label, hint, value, error, disabled, onChange }: NumberFieldProps) {
  return (
    <label className={`pf-field ${error ? 'pf-field--error' : ''}`}>
      <span className="pf-field__label">{label}</span>
      <input type="number" inputMode="numeric" min={0} step={1} value={value} disabled={disabled} aria-invalid={Boolean(error)} onChange={(e) => onChange(e.target.value)} />
      {error ? (
        <span className="field__error" role="alert">
          {error}
        </span>
      ) : (
        <span className="pf-field__hint">{hint}</span>
      )}
    </label>
  );
}

// The rules of the referral programme. Checked again by the server.
export default function ReferralSettingsForm() {
  const { notify } = useShop();
  const [saved, setSaved] = useState<Values | null>(null);
  const [values, setValues] = useState<Values | null>(null);
  const [loadError, setLoadError] = useState('');
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [busy, setBusy] = useState(false);

  const load = () => {
    setLoadError('');
    referralApi
      .settings()
      .then(({ settings }) => {
        setSaved(toValues(settings));
        setValues(toValues(settings));
      })
      .catch((err) => setLoadError(readApiError(err).message));
  };
  useEffect(load, []);

  const changed = JSON.stringify(values) !== JSON.stringify(saved);
  const change = (next: Partial<Values>) => {
    setValues((v) => v && { ...v, ...next });
    setErrors({});
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!values) return;
    setBusy(true);
    setErrors({});
    try {
      const { settings } = await referralApi.saveSettings(toSettings(values));
      setSaved(toValues(settings));
      setValues(toValues(settings));
      notify('The new rules apply from now on.', { title: 'Settings saved' });
    } catch (err) {
      const { message, fields } = readApiError(err);
      setErrors(fields);
      notify(Object.keys(fields).length ? 'Please check the marked fields.' : message, { title: 'Couldn’t save the settings', variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <AccountPanel title="Referral settings" description="New rules apply from now on. Coupons already given out and completed referrals keep theirs.">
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
          <span className="skeleton" />
        </div>
      ) : (
        <form className="cpn-settings ref-settings" onSubmit={submit} noValidate>
          <label className="pf-toggle">
            <input type="checkbox" checked={values.enabled} disabled={busy} onChange={(e) => change({ enabled: e.target.checked })} />
            <span>
              <b>Customers can refer friends</b>
              <small>When off, no invitations are sent and links stop working. Friends who have joined already still count.</small>
            </span>
          </label>

          {SIDES.map((side) => {
            const reward = values[side];
            const set = (next: Partial<RewardValues>) => change({ [side]: { ...reward, ...next } });
            const error = (name: keyof RewardValues) => errors[`${side}.${name}`];
            return (
              <fieldset key={side}>
                <legend>{side === 'referrerReward' ? 'Coupon for the customer who invites' : 'Welcome coupon for the friend'}</legend>
                <div className="cpn-settings__fields">
                  <label className="pf-field">
                    <span className="pf-field__label">Kind</span>
                    <select value={reward.type} disabled={busy} onChange={(e) => set({ type: e.target.value as ReferralReward['type'] })}>
                      <option value="percentage">Percentage</option>
                      <option value="fixed">Fixed amount</option>
                    </select>
                  </label>
                  <NumberField
                    label={reward.type === 'fixed' ? 'Discount (৳)' : 'Discount (%)'}
                    hint="Taken off the products"
                    value={reward.value}
                    error={error('value')}
                    disabled={busy}
                    onChange={(value) => set({ value })}
                  />
                  {reward.type === 'percentage' && (
                    <NumberField
                      label="Maximum discount (৳)"
                      hint="Empty for no maximum"
                      value={reward.maxDiscount}
                      error={error('maxDiscount')}
                      disabled={busy}
                      onChange={(maxDiscount) => set({ maxDiscount })}
                    />
                  )}
                  <NumberField
                    label="Minimum purchase (৳)"
                    hint="To use the coupon. 0 for none"
                    value={reward.minPurchase}
                    error={error('minPurchase')}
                    disabled={busy}
                    onChange={(minPurchase) => set({ minPurchase })}
                  />
                </div>
              </fieldset>
            );
          })}

          <fieldset>
            <legend>When a referral counts</legend>
            <div className="cpn-settings__fields">
              <NumberField
                label="Minimum order (৳)"
                hint="Products only, before discounts"
                value={values.minQualifyingPurchase}
                error={errors.minQualifyingPurchase}
                disabled={busy}
                onChange={(minQualifyingPurchase) => change({ minQualifyingPurchase })}
              />
              <label className="pf-field">
                <span className="pf-field__label">The order has to be</span>
                <select value={values.qualifyingStatus} disabled={busy} onChange={(e) => change({ qualifyingStatus: e.target.value as ReferralSettings['qualifyingStatus'] })}>
                  <option value="delivered">Delivered and paid</option>
                  <option value="shipped">Shipped and paid</option>
                  <option value="placed">Paid</option>
                </select>
                <span className="pf-field__hint">Cash on delivery is paid at delivery</span>
              </label>
              <NumberField
                label="Coupons valid for (days)"
                hint="Both coupons"
                value={values.couponValidityDays}
                error={errors.couponValidityDays}
                disabled={busy}
                onChange={(couponValidityDays) => change({ couponValidityDays })}
              />
            </div>
          </fieldset>

          <fieldset>
            <legend>Limits</legend>
            <div className="cpn-settings__fields">
              {LIMITS.map(([name, label, hint]) => (
                <NumberField key={name} label={label} hint={hint} value={values[name]} error={errors[name]} disabled={busy} onChange={(value) => change({ [name]: value })} />
              ))}
            </div>
          </fieldset>

          <div className="cpn-settings__actions">
            <button
              type="button"
              className="btn btn--ghost"
              disabled={busy || !changed}
              onClick={() => {
                setValues(saved);
                setErrors({});
              }}
            >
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
