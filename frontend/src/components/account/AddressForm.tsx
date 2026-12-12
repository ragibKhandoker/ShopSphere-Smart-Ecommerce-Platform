import { AlertCircle, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import type { Address, AddressInput, AddressType, FieldErrors } from '../../types/account.ts';
import { validateAddress } from '../../utils/accountValidation.ts';
import FormField from '../auth/FormField.jsx';

export const ADDRESS_TYPES: { value: AddressType; label: string }[] = [
  { value: 'home', label: 'Home' },
  { value: 'office', label: 'Office' },
  { value: 'other', label: 'Other' },
];

export const emptyAddress = (fullName = '', phone = ''): AddressInput => ({
  fullName,
  phone,
  street: '',
  city: '',
  state: '',
  postalCode: '',
  country: 'Bangladesh',
  type: 'home',
  isDefault: false,
});

/** The editable part of a saved address. */
export const addressInput = ({ fullName, phone, street, city, state, postalCode, country, type, isDefault }: Address): AddressInput => ({
  fullName,
  phone,
  street,
  city,
  state,
  postalCode,
  country,
  type,
  isDefault,
});

interface AddressFormProps {
  initial: AddressInput;
  isEdit: boolean;
  /** The address being edited is already the default, so the box can't be unticked. */
  lockedDefault?: boolean;
  /** Saves the address; resolves to field errors and a message if the server rejected it. */
  onSave: (data: AddressInput) => Promise<{ message: string; fields: FieldErrors } | null>;
  onCancel: () => void;
}

// Add / edit form for one delivery address.
export default function AddressForm({ initial, isEdit, lockedDefault = false, onSave, onCancel }: AddressFormProps) {
  const [form, setForm] = useState<AddressInput>(initial);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [alert, setAlert] = useState('');
  const [saving, setSaving] = useState(false);
  const ref = useRef<HTMLFormElement>(null);

  // The form opens above the list: bring it into view and put the cursor in the first box.
  useEffect(() => {
    const form = ref.current;
    if (!form) return;
    form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    form.querySelector('input')?.focus({ preventScroll: true });
  }, []);

  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
    if (errors[name]) setErrors((er) => ({ ...er, [name]: undefined }));
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const found = validateAddress(form);
    setErrors(found);
    setAlert('');
    if (Object.keys(found).length) return;

    setSaving(true);
    const failed = await onSave(form);
    setSaving(false);
    if (failed) {
      setErrors(failed.fields);
      setAlert(failed.message);
    }
  };

  const field = (name: keyof AddressInput) => ({
    name,
    value: String(form[name]),
    onChange,
    error: errors[name],
  });

  return (
    <form ref={ref} className="account-form address-form" onSubmit={onSubmit} noValidate>
      <h3>{isEdit ? 'Edit address' : 'Add a new address'}</h3>

      <div className="account-form__grid">
        <FormField label="Full name" {...field('fullName')} autoComplete="name" maxLength={60} />
        <FormField label="Phone number" type="tel" {...field('phone')} autoComplete="tel" placeholder="017XXXXXXXX" />
        <div className="account-form__wide">
          <FormField
            label="Street address"
            {...field('street')}
            autoComplete="street-address"
            placeholder="House, road, area"
            maxLength={200}
          />
        </div>
        <FormField label="City" {...field('city')} autoComplete="address-level2" placeholder="Dhaka" />
        <FormField label="State / District" {...field('state')} autoComplete="address-level1" placeholder="Dhaka" />
        <FormField
          label="Postal code"
          {...field('postalCode')}
          autoComplete="postal-code"
          inputMode={form.country.trim().toLowerCase() === 'bangladesh' ? 'numeric' : 'text'}
          placeholder="1207"
          maxLength={12}
        />
        <FormField label="Country" {...field('country')} autoComplete="country-name" />
      </div>

      <fieldset className="address-type">
        <legend>Address type</legend>
        <div className="address-type__options">
          {ADDRESS_TYPES.map((t) => (
            <label key={t.value} className={form.type === t.value ? 'is-active' : ''}>
              <input
                type="radio"
                name="type"
                value={t.value}
                checked={form.type === t.value}
                onChange={() => setForm((f) => ({ ...f, type: t.value }))}
              />
              {t.label}
            </label>
          ))}
        </div>
      </fieldset>

      <label className={`address-default-check ${lockedDefault ? 'is-locked' : ''}`}>
        <input
          type="checkbox"
          checked={form.isDefault || lockedDefault}
          disabled={lockedDefault}
          onChange={(e) => setForm((f) => ({ ...f, isDefault: e.target.checked }))}
        />
        <span>
          Use as my default delivery address
          {lockedDefault && (
            <small>
              {isEdit
                ? 'This is your default. Choose another address as default to change it.'
                : 'Your first address is always your default.'}
            </small>
          )}
        </span>
      </label>

      {alert && (
        <p className="form-alert" role="alert">
          <AlertCircle size={18} /> {alert}
        </p>
      )}

      <div className="account-form__actions">
        <button type="button" className="btn btn--ghost" onClick={onCancel} disabled={saving}>
          Cancel
        </button>
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving && <Loader2 size={16} className="spin" />}
          {saving ? 'Saving…' : isEdit ? 'Save address' : 'Add address'}
        </button>
      </div>
    </form>
  );
}
