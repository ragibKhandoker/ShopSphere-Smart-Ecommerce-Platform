import { AlertCircle, Loader2, Mail, Pencil, Phone, UserRound } from 'lucide-react';
import { useState, type ChangeEvent, type FormEvent } from 'react';
import { accountApi } from '../../api/accountApi.ts';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { FieldErrors, ProfileInput, User } from '../../types/account.ts';
import { readApiError, validateProfile } from '../../utils/accountValidation.ts';
import FormField from '../auth/FormField.jsx';
import AccountPanel from './AccountPanel.tsx';
import ProfilePhotoPicker from './ProfilePhotoPicker.tsx';

const fromUser = (u: User): ProfileInput => ({ name: u.name, email: u.email, phone: u.phone || '' });

export const memberSinceText = (u: User) =>
  new Date(u.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

// Profile information: photo on the left (uploaded on its own), details on the right with an
// Edit button that turns them into a form. Details save with PUT /api/users/profile.
export default function ProfileForm() {
  const { user, updateUser } = useAuth();
  const { notify } = useShop();
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<ProfileInput>(() => fromUser(user!));
  const [errors, setErrors] = useState<FieldErrors>({});
  const [alert, setAlert] = useState('');
  const [saving, setSaving] = useState(false);

  if (!user) return null;

  const startEdit = () => {
    setForm(fromUser(user));
    setErrors({});
    setAlert('');
    setEditing(true);
  };

  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    const { name, value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
    if (errors[name]) setErrors((er) => ({ ...er, [name]: undefined }));
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const found = validateProfile(form);
    setErrors(found);
    setAlert('');
    if (Object.keys(found).length) return;

    setSaving(true);
    try {
      const res = await accountApi.updateProfile(form);
      updateUser(res.user);
      setEditing(false);
      notify('Your profile details have been saved.', { title: 'Profile updated' });
    } catch (err) {
      const { message, fields } = readApiError(err);
      setErrors(fields);
      setAlert(message);
    } finally {
      setSaving(false);
    }
  };

  const rows = [
    { label: 'Full name', value: user.name },
    { label: 'Email address', value: user.email },
    { label: 'Mobile number', value: user.phone, empty: 'Not added yet' },
    { label: 'Account type', value: user.role === 'admin' ? 'Administrator' : user.role === 'seller' ? 'Seller' : 'Customer' },
    { label: 'Member since', value: memberSinceText(user) },
  ];

  return (
    <AccountPanel
      title="Profile information"
      description={
        user.role === 'admin'
          ? 'Your name, photo and contact details as the store’s administrator.'
          : 'Your name and contact details, used for orders and delivery updates.'
      }
      action={
        !editing && (
          <button type="button" className="btn btn--ghost btn--sm" onClick={startEdit}>
            <Pencil size={15} /> Edit profile
          </button>
        )
      }
    >
      <div className="profile-view">
        <ProfilePhotoPicker />
        {!editing ? (
          <dl className="info-list">
            {rows.map((r) => (
              <div key={r.label}>
                <dt>{r.label}</dt>
                <dd className={r.value ? '' : 'is-missing'}>{r.value || r.empty}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <form className="account-form" onSubmit={onSubmit} noValidate>
            <div className="account-form__grid">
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
              <FormField
                label="Email address"
                name="email"
                type="email"
                value={form.email}
                onChange={onChange}
                error={errors.email}
                icon={Mail}
                autoComplete="email"
                required
              />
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
                hint={user.role === 'admin' ? 'Optional.' : 'Optional. Used for delivery updates.'}
              />
            </div>

            {alert && (
              <p className="form-alert" role="alert">
                <AlertCircle size={18} /> {alert}
              </p>
            )}

            <div className="account-form__actions">
              <button type="button" className="btn btn--ghost" onClick={() => setEditing(false)} disabled={saving}>
                Cancel
              </button>
              <button type="submit" className="btn btn--primary" disabled={saving}>
                {saving && <Loader2 size={16} className="spin" />}
                {saving ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </form>
        )}
      </div>
    </AccountPanel>
  );
}
