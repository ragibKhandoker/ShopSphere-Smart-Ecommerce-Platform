import { AlertCircle, Cake, Loader2, Mail, Phone, UserRound } from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { accountApi } from '../../api/accountApi.ts';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { FieldErrors, ProfileInput, User } from '../../types/account.ts';
import { MAX_AGE, MIN_AGE, readApiError, validateProfile, yearsAgo } from '../../utils/accountValidation.ts';
import FormField from '../auth/FormField.jsx';

const fromUser = (u: User): ProfileInput => ({
  name: u.name,
  email: u.email,
  phone: u.phone || '',
  dateOfBirth: u.dateOfBirth || '',
});

interface ProfileEditFormProps {
  /** Show one box only (the profile setup dialog); the other details are kept as they are. */
  only?: keyof ProfileInput;
  onSaved: () => void;
  onCancel: () => void;
}

// Name, email, phone and date of birth. Saves with PUT /api/v1/users/profile.
export default function ProfileEditForm({ only, onSaved, onCancel }: ProfileEditFormProps) {
  const { user, updateUser } = useAuth();
  const { notify } = useShop();
  const ref = useRef<HTMLFormElement>(null);
  const [form, setForm] = useState<ProfileInput>(() => fromUser(user!));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [alert, setAlert] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (only) ref.current?.querySelector('input')?.focus();
  }, [only]);

  if (!user) return null;

  const shows = (name: string) => !only || only === name;

  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
    if (errors[name]) setErrors((er) => ({ ...er, [name]: undefined }));
  };

  // A problem with a box that isn't on screen is told in the alert instead.
  const showErrors = (found: FieldErrors, message = '') => {
    setErrors(found);
    const hidden = Object.keys(found).find((name) => !shows(name));
    setAlert((hidden && found[hidden]) || message);
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const found = validateProfile(form);
    // The one box in the dialog is what's missing, so leaving it empty isn't an answer.
    if (only && !form[only].trim()) found[only] ??= 'Please fill this in';
    showErrors(found);
    if (Object.keys(found).length) return;

    setSaving(true);
    try {
      const res = await accountApi.updateProfile(form);
      updateUser(res.user);
      notify(
        user.emailVerified && !res.user.emailVerified
          ? 'Your new email address still needs to be verified.'
          : 'Your profile details have been saved.',
        { title: 'Profile updated' },
      );
      onSaved();
    } catch (err) {
      const { message, fields } = readApiError(err);
      showErrors(fields, message);
      setSaving(false);
    }
  };

  return (
    <form ref={ref} className="account-form" onSubmit={onSubmit} noValidate>
      <div className={`account-form__grid ${only ? 'account-form__grid--single' : ''}`}>
        {shows('name') && (
          <FormField
            label="Full name"
            name="name"
            value={form.name}
            onChange={onChange}
            error={errors.name}
            icon={UserRound}
            autoComplete="name"
            maxLength={60}
            required
          />
        )}
        {shows('email') && (
          <FormField
            label="Email address"
            name="email"
            type="email"
            value={form.email}
            onChange={onChange}
            error={errors.email}
            hint={
              user.twoFactorEnabled
                ? 'Your sign-in codes go here. To change it, turn off two-step sign-in under Password & security first.'
                : 'A new address has to be verified with a code.'
            }
            readOnly={user.twoFactorEnabled}
            icon={Mail}
            autoComplete="email"
            required
          />
        )}
        {shows('phone') && (
          <FormField
            label="Mobile number"
            name="phone"
            type="tel"
            value={form.phone}
            onChange={onChange}
            error={errors.phone}
            icon={Phone}
            autoComplete="tel"
            placeholder="017XXXXXXXX"
            hint={user.role === 'admin' ? 'Optional.' : 'Used for delivery updates.'}
          />
        )}
        {shows('dateOfBirth') && (
          <FormField
            label="Date of birth"
            name="dateOfBirth"
            type="date"
            value={form.dateOfBirth}
            onChange={onChange}
            error={errors.dateOfBirth}
            icon={Cake}
            autoComplete="bday"
            min={yearsAgo(MAX_AGE)}
            max={yearsAgo(MIN_AGE)}
            hint="Optional. Only you can see it."
          />
        )}
      </div>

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
          {saving ? 'Saving…' : 'Save changes'}
        </button>
      </div>
    </form>
  );
}
