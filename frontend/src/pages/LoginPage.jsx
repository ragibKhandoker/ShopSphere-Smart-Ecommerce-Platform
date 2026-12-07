import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import AuthLayout from '../components/auth/AuthLayout.jsx';
import FormField from '../components/auth/FormField.jsx';
import Preloader, { usePreloader } from '../components/common/Preloader.tsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useShop } from '../context/ShopContext.tsx';
import { sized } from '../utils/image.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const IMAGE = 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=1000&h=1400&fit=crop&auto=format&q=80';

const validate = ({ email, password }) => {
  const errors = {};
  if (!email.trim()) errors.email = 'Email is required';
  else if (!EMAIL_RE.test(email.trim())) errors.email = 'Please enter a valid email address';
  if (!password) errors.password = 'Password is required';
  return errors;
};

export default function LoginPage() {
  const { login } = useAuth();
  const { notify } = useShop();
  const location = useLocation();

  const [form, setForm] = useState({ email: '', password: '', remember: true });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // Short brand preloader before the form appears; it also fetches the side photo (same size
  // AuthLayout asks for) so the card opens complete.
  const ready = usePreloader(1100, sized(IMAGE, 720));

  const update = (field) => (e) => {
    const value = field === 'remember' ? e.target.checked : e.target.value;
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
      const user = await login({ email: form.email.trim(), password: form.password, remember: form.remember });
      notify(`Welcome back, ${user.name.split(' ')[0]}! Good to see you again.`, { title: 'Signed in successfully' });
      // GuestRoute redirects back to where the user came from as soon as they're signed in.
    } catch (err) {
      setErrors(err.errors || {});
      setFormError(err.status ? err.message : 'Can’t reach the server. Check your connection and try again.');
      setSubmitting(false);
    }
  };

  if (!ready) return <Preloader message="Getting your sign-in ready…" />;

  return (
    <AuthLayout
      image={IMAGE}
      eyebrow="Welcome back"
      heading="Your favourite store, one sign-in away."
      text="Track orders, save your wishlist and check out faster with your ShopSphere account."
    >
      <div className="auth__form-head">
        <h1>Sign in to your account</h1>
        <p>
          New to ShopSphere? <Link to="/register" state={location.state}>Create an account</Link>
        </p>
      </div>

      {formError && (
        <div className="form-alert" role="alert">
          <span>{formError}</span>
        </div>
      )}

      <form className="auth__form" onSubmit={onSubmit} noValidate>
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
          autoFocus
        />
        <FormField
          label="Password"
          type="password"
          name="password"
          autoComplete="current-password"
          placeholder="Enter your password"
          value={form.password}
          onChange={update('password')}
          error={errors.password}
          disabled={submitting}
          aside={
            <button type="button" className="link-sm" onClick={() => notify('Password reset is coming soon!')}>
              Forgot password?
            </button>
          }
        />

        <label className="checkbox">
          <input type="checkbox" checked={form.remember} onChange={update('remember')} disabled={submitting} />
          <span>Keep me signed in</span>
        </label>

        <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={submitting}>
          {submitting ? (
            <>
              <Loader2 size={18} className="spin" /> Signing in…
            </>
          ) : (
            <>
              Sign In
            </>
          )}
        </button>
      </form>

      <p className="auth__legal">
        By continuing you agree to ShopSphere’s <a href="#">Terms of Use</a> and <a href="#">Privacy Policy</a>.
      </p>
    </AuthLayout>
  );
}
