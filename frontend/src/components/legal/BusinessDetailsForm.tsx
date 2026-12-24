import type { BusinessInfo, BusinessInfoResponse } from '@shopsphere/shared';
import { AlertCircle, Info, Loader2, Save } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { adminLegalApi } from '../../api/legalApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import { setBusinessInfo } from '../../hooks/useBusinessInfo.ts';
import { readApiError } from '../../utils/accountValidation.ts';
import { formatDateTime } from '../../utils/orderStatus.ts';

interface Field {
  name: keyof BusinessInfo;
  label: string;
  hint?: string;
  max: number;
  rows?: number;
  type?: string;
}

const GROUPS: { title: string; text: string; fields: Field[] }[] = [
  {
    title: 'Contact details',
    text: 'Shown on the contact page and in the footer as soon as you save.',
    fields: [
      { name: 'contactEmail', label: 'Support email', max: 254, type: 'email' },
      { name: 'contactPhone', label: 'Support phone', max: 40, type: 'tel' },
      { name: 'contactAddress', label: 'Address', max: 300, rows: 2 },
      { name: 'supportHours', label: 'Support hours', max: 120, hint: 'The hours somebody really answers.' },
    ],
  },
  {
    title: 'Social profiles',
    text: 'Only the ones you fill in appear in the footer.',
    fields: [
      { name: 'facebookUrl', label: 'Facebook', max: 300, type: 'url' },
      { name: 'instagramUrl', label: 'Instagram', max: 300, type: 'url' },
      { name: 'youtubeUrl', label: 'YouTube', max: 300, type: 'url' },
      { name: 'xUrl', label: 'X', max: 300, type: 'url' },
    ],
  },
  {
    title: 'What the policies say',
    text: 'Used in the policies the next time you publish them. While one is empty, the policy uses neutral wording that promises nothing.',
    fields: [
      { name: 'businessIdentity', label: 'Registered business name and number', max: 300, rows: 2, hint: 'A full sentence for the Terms, e.g. who runs this website and its registration number.' },
      { name: 'privacyEmail', label: 'Email for privacy requests', max: 254, type: 'email', hint: 'Empty: the support email.' },
      { name: 'governingLaw', label: 'Governing law and courts', max: 1000, rows: 3 },
      { name: 'returnShipping', label: 'Who pays for sending an item back', max: 1000, rows: 3 },
      { name: 'nonReturnableItems', label: 'Items that can’t be returned', max: 2000, rows: 4, hint: 'One per line.' },
      { name: 'refundTiming', label: 'How long refunds take', max: 1000, rows: 2, hint: 'Only a time you can keep.' },
      { name: 'sellerPayoutTerms', label: 'How and when sellers are paid', max: 2000, rows: 4 },
      { name: 'prohibitedProducts', label: 'Products that can’t be sold', max: 4000, rows: 6, hint: 'One per line. This is the text of the policy; the automatic checks are set under Listing moderation.' },
    ],
  },
];

/** The details and decisions only the owner can give (docs/LEGAL_PAGES.md). */
export default function BusinessDetailsForm({ onSaved }: { onSaved: () => void }) {
  const { notify } = useShop();
  const [saved, setSaved] = useState<BusinessInfoResponse | null>(null);
  const [form, setForm] = useState<BusinessInfo | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await adminLegalApi.businessInfo();
      setSaved(res);
      setForm(res.info);
    } catch (err) {
      setError(readApiError(err).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!form) {
    return error ? (
      <div className="hlp-admin-error" role="alert">
        <AlertCircle size={18} aria-hidden="true" />
        <span>{error}</span>
        <button type="button" className="btn btn--ghost btn--sm" onClick={load}>
          Try again
        </button>
      </div>
    ) : (
      <div className="hlp-admin-skeleton" aria-busy="true">
        <span />
        <span />
        <span />
      </div>
    );
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrors({});
    try {
      const res = await adminLegalApi.saveBusinessInfo(form);
      setSaved(res);
      setForm(res.info);
      setBusinessInfo(res.info);
      notify('Business details saved', { variant: 'success' });
      onSaved();
    } catch (err) {
      const { message, fields } = readApiError(err);
      setErrors(fields as Record<string, string>);
      notify(message, { variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  const dirty = saved !== null && Object.entries(form).some(([k, v]) => saved.info[k as keyof BusinessInfo] !== v);

  return (
    <form className="hlp-form" onSubmit={submit} noValidate>
      <div className="lgl-note">
        <Info size={20} aria-hidden="true" />
        <p>Enter only what is true and decided. Published policies keep their text until you publish them again; the list then shows which ones need it.</p>
      </div>
      {GROUPS.map((g) => (
        <fieldset key={g.title} className="lgl-group">
          <legend>{g.title}</legend>
          <p>{g.text}</p>
          <div className="hlp-form__grid">
            {g.fields.map((f) => {
              const props = {
                value: form[f.name],
                maxLength: f.max,
                'aria-invalid': Boolean(errors[f.name]),
                onChange: (e: { target: { value: string } }) => {
                  const { value } = e.target;
                  setForm((v) => v && { ...v, [f.name]: value });
                  setErrors((er) => ({ ...er, [f.name]: '' }));
                },
              };
              return (
                <label key={f.name} className={`hlp-field${f.rows ? ' hlp-field--wide' : ''}`}>
                  <span>
                    {f.label} {!form[f.name] && <em className="lgl-empty">not filled in</em>}
                  </span>
                  {f.rows ? <textarea rows={f.rows} className="lgl-short" {...props} /> : <input type={f.type ?? 'text'} {...props} />}
                  {errors[f.name] ? <small className="hlp-field__error">{errors[f.name]}</small> : f.hint && <small>{f.hint}</small>}
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
      <div className="hlp-form__actions">
        {saved?.updatedAt && (
          <span className="hlp-muted lgl-saved">
            Saved {formatDateTime(saved.updatedAt)}
            {saved.updatedBy && ` by ${saved.updatedBy.name}`}
          </span>
        )}
        <button type="submit" className="btn btn--primary" disabled={saving || !dirty}>
          {saving ? <Loader2 className="spin" size={16} aria-hidden="true" /> : <Save size={16} aria-hidden="true" />} Save details
        </button>
      </div>
    </form>
  );
}
