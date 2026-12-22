import { AlertCircle, Loader2, Lock } from 'lucide-react';
import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import { accountApi } from '../../api/accountApi.ts';
import { useShop } from '../../context/ShopContext.tsx';
import type { FieldErrors, PasswordInput } from '../../types/account.ts';
import { readApiError, validatePassword } from '../../utils/accountValidation.ts';
import FormField from '../auth/FormField.jsx';
import PasswordStrength from '../auth/PasswordStrength.jsx';

const EMPTY: PasswordInput = { currentPassword: '', newPassword: '', confirmPassword: '' };

// Change password (PUT /api/v1/users/change-password). Accounts made with Google that have
// no password yet get a "set a password" form without the current-password field.
// The server also signs the account out on every other device.
export default function ChangePasswordForm({ onChanged }: { onChanged?: () => void }) {
  const { notify } = useShop();
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  const [form, setForm] = useState<PasswordInput>(EMPTY);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [alert, setAlert] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    accountApi
      .getProfile()
      .then((res) => !cancelled && setHasPassword(res.hasPassword))
      // If the check fails, assume a password exists: the server decides anyway.
      .catch(() => !cancelled && setHasPassword(true));
    return () => {
      cancelled = true;
    };
  }, []);

  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
    if (errors[name]) setErrors((er) => ({ ...er, [name]: undefined }));
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const withPassword = hasPassword !== false;
    const found = validatePassword(form, withPassword);
    setErrors(found);
    setAlert('');
    if (Object.keys(found).length) return;

    setSaving(true);
    try {
      const res = await accountApi.changePassword(form);
      setForm(EMPTY);
      setHasPassword(true);
      notify(res.message, { title: withPassword ? 'Password changed' : 'Password set' });
      onChanged?.();
    } catch (err) {
      const { message, fields } = readApiError(err);
      setErrors(fields);
      setAlert(message);
    } finally {
      setSaving(false);
    }
  };

  if (hasPassword === null) {
    return (
      <div className="account-loading" aria-busy="true">
        <Loader2 size={18} className="spin" /> Loading…
      </div>
    );
  }

  return (
    <form className="account-form password-form" onSubmit={onSubmit} noValidate>
      {!hasPassword && (
        <p className="acc-note">You sign in with Google. Set a password to also sign in with your email address.</p>
      )}

      {hasPassword && (
        <FormField
          label="Current password"
          name="currentPassword"
          type="password"
          value={form.currentPassword}
          onChange={onChange}
          error={errors.currentPassword}
          icon={Lock}
          autoComplete="current-password"
          maxLength={128}
        />
      )}
      <div className="password-form__new">
        <FormField
          label="New password"
          name="newPassword"
          type="password"
          value={form.newPassword}
          onChange={onChange}
          error={errors.newPassword}
          icon={Lock}
          autoComplete="new-password"
          maxLength={128}
        />
        <PasswordStrength password={form.newPassword} />
      </div>
      <FormField
        label="Confirm new password"
        name="confirmPassword"
        type="password"
        value={form.confirmPassword}
        onChange={onChange}
        error={errors.confirmPassword}
        icon={Lock}
        autoComplete="new-password"
        maxLength={128}
      />

      {alert && (
        <p className="form-alert" role="alert">
          <AlertCircle size={18} /> {alert}
        </p>
      )}

      <div className="account-form__actions account-form__actions--start">
        <button type="submit" className="btn btn--primary" disabled={saving}>
          {saving && <Loader2 size={16} className="spin" />}
          {saving ? 'Saving…' : hasPassword ? 'Update password' : 'Set password'}
        </button>
      </div>
    </form>
  );
}
