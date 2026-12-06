import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import AuthLayout from '../components/auth/AuthLayout.jsx';
import FormField from '../components/auth/FormField.jsx';
import PasswordStrength, { isStrongPassword } from '../components/auth/PasswordStrength.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useShop } from '../context/ShopContext.tsx';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^(?:\+?88)?01[3-9]\d{8}$/;
const IMAGE = 'https://images.unsplash.com/photo-1555529669-e69e7aa0ba9a?w=1000&h=1400&fit=crop&auto=format&q=80';

// Same rules as the backend validator, checked here first for instant feedback.
const validate = ({ name, email, phone, password, confirm, terms }) => {
  const errors = {};
  const n = name.trim();
  if (!n) errors.name = 'Full name is required';
  else if (n.length < 2 || n.length > 60) errors.name = 'Full name must be 2–60 characters';

  if (!email.trim()) errors.email = 'Email is required';
  else if (!EMAIL_RE.test(email.trim())) errors.email = 'Please enter a valid email address';

  const p = phone.replace(/[\s-]/g, '');
  if (p && !PHONE_RE.test(p)) errors.phone = 'Enter a valid Bangladeshi mobile number (e.g. 017XXXXXXXX)';

  if (!password) errors.password = 'Password is required';
  else if (!isStrongPassword(password)) errors.password = 'Password doesn’t meet all the requirements below';

  if (!confirm) errors.confirm = 'Please confirm your password';
  else if (confirm !== password) errors.confirm = 'Passwords don’t match';

  if (!terms) errors.terms = 'Please accept the Terms and Privacy Policy';
  return errors;
};

export default function RegisterPage() {
  const { register } = useAuth();
  const { notify } = useShop();
  const location = useLocation();

  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', confirm: '', terms: false });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const update = (field) => (e) => {
    const value = field === 'terms' ? e.target.checked : e.target.value;
    setForm((f) => ({ ...f, [field]: value }));
    if (errors[field]) setErrors((er) => ({ ...er, [field]: '' }));
    setFormError('');
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;

    const found = validate(form);
    setErrors(found);
    if (Object.keys(found).length) return;

    setSubmitting(true);
    setFormError('');
    try {
      const user = await register({
        name: form.name.trim(),
        email: form.email.trim(),
        phone: form.phone.replace(/[\s-]/g, ''),
        password: form.password,
      });
      notify(`Welcome to ShopSphere, ${user.name.split(' ')[0]}! Your account is ready.`);
      // GuestRoute redirects back to where the user came from as soon as they're signed in.
    } catch (err) {
      setErrors(err.errors || {});
      setFormError(err.status ? err.message : 'Can’t reach the server. Check your connection and try again.');
      setSubmitting(false);
    }
  };

  return (
    <AuthLayout
      compact
      image={IMAGE}
      eyebrow="Join ShopSphere"
      heading="Create an account and start saving today."
      text="Members get ৳500 off their first order with code SPHERE500, early access to sales and faster checkout."
    >
      <div className="auth__form-head">
        <h1>Create your account</h1>
        <p>
          Already have an account? <Link to="/login" state={location.state}>Sign in</Link>
        </p>
      </div>

      {formError && (
        <div className="form-alert" role="alert">
          <span>{formError}</span>
        </div>
      )}

      <form className="auth__form" onSubmit={onSubmit} noValidate>
        <FormField
          label="Full name"
          name="name"
          autoComplete="name"
          placeholder="John Doe"
          value={form.name}
          onChange={update('name')}
          error={errors.name}
          disabled={submitting}
          autoFocus
        />
        <div className="auth__row">
          <FormField
            label="Email address"
            type="email"
            name="email"
            autoComplete="email"
            placeholder="you@example.com"
            value={form.email}
            onChange={update('email')}
            error={errors.email}
            disabled={submitting}
          />
          <FormField
            label={
              <>
                Phone <span className="field__optional">(optional)</span>
              </>
            }
            type="tel"
            name="phone"
            autoComplete="tel"
            placeholder="017XXXXXXXX"
            value={form.phone}
            onChange={update('phone')}
            error={errors.phone}
            disabled={submitting}
          />
        </div>
        <div className="auth__row">
          <FormField
            label="Password"
            type="password"
            name="password"
            autoComplete="new-password"
            placeholder="Create a password"
            value={form.password}
            onChange={update('password')}
            error={errors.password}
            disabled={submitting}
          />
          <FormField
            label="Confirm password"
            type="password"
            name="confirm"
            autoComplete="new-password"
            placeholder="Re-enter password"
            value={form.confirm}
            onChange={update('confirm')}
            error={errors.confirm}
            disabled={submitting}
          />
        </div>
        <PasswordStrength password={form.password} />
        <div>
          <label className={`checkbox ${errors.terms ? 'checkbox--error' : ''}`}>
            <input type="checkbox" checked={form.terms} onChange={update('terms')} disabled={submitting} />
            <span>
              I agree to the <a href="#">Terms of Use</a> and <a href="#">Privacy Policy</a>
            </span>
          </label>
          {errors.terms && (
            <p className="field__error" role="alert">
              {errors.terms}
            </p>
          )}
        </div>

        <button type="submit" className="btn btn--primary btn--block auth__submit" disabled={submitting}>
          {submitting ? (
            <>
              <Loader2 size={18} className="spin" /> Creating account…
            </>
          ) : (
            <>
              Create Account
            </>
          )}
        </button>
      </form>
    </AuthLayout>
  );
}
