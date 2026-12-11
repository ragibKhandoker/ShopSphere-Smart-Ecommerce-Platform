import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import AccountTypeSwitch from '../components/auth/AccountTypeSwitch.tsx';
import AuthLayout from '../components/auth/AuthLayout.jsx';
import FormField from '../components/auth/FormField.jsx';
import GoogleButton from '../components/auth/GoogleButton.tsx';
import Preloader, { usePreloader } from '../components/common/Preloader.tsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useShop } from '../context/ShopContext.tsx';
import { sized } from '../utils/image.js';
import { pendingSignup } from '../utils/pendingSignup.ts';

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
  const { login, loginWithGoogle, sessionNotice } = useAuth();
  const { notify } = useShop();
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  // Buyer or seller: the account itself decides where you land, this sets the page's wording.
  const isSeller = params.get('type') === 'seller';
  const setType = (next) => setParams(next === 'seller' ? { type: 'seller' } : {}, { replace: true, state: location.state });

  // Coming back from "forgot password": the email is filled in.
  const [form, setForm] = useState(() => ({ email: location.state?.email ?? '', password: '', remember: true }));
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const busy = submitting || googleBusy;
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
    if (busy) return;

    const found = validate(form);
    setErrors(found);
    if (Object.keys(found).length) return;

    setSubmitting(true);
    setFormError('');
    try {
      const user = await login({ email: form.email.trim(), password: form.password, remember: form.remember });
      const first = user.name.split(' ')[0];
      if (isSeller && user.role !== 'seller') {
        // Signed in on the seller tab with a shopping account: say so instead of failing.
        notify(`You’re signed in with your shopping account, ${first}. To sell, open a seller account with another email.`, {
          title: 'This isn’t a seller account',
          variant: 'info',
        });
      } else if (user.role === 'seller') {
        notify(`Welcome back, ${first}! Opening your Seller Center.`, { title: 'Signed in successfully' });
      } else {
        notify(`Welcome back, ${first}! Good to see you again.`, { title: 'Signed in successfully' });
      }
      // GuestRoute redirects as soon as they're signed in: sellers to the Seller Center,
      // everyone else back to where they came from.
    } catch (err) {
      // Signed up but never entered the email code: finish that first.
      if (err.code === 'EMAIL_NOT_VERIFIED' && err.data?.verification) {
        const v = err.data.verification;
        pendingSignup.save(v, { name: v.name, accountType: v.role === 'seller' ? 'seller' : 'buyer' });
        notify(err.message, { title: 'Verify your email to continue', variant: 'info', duration: 6000 });
        navigate('/verify-email', { state: location.state });
        return;
      }
      setErrors(err.errors || {});
      setFormError(err.status ? err.message : 'Can’t reach the server. Check your connection and try again.');
      setSubmitting(false);
    }
  };

  // Google sign-in: signs in an existing account (linked by its verified email) or creates a
  // new shopping account. GuestRoute then redirects, exactly as after a password sign-in.
  const onGoogle = async (credential) => {
    if (busy) return;
    setGoogleBusy(true);
    setFormError('');
    try {
      const { user, isNewUser } = await loginWithGoogle(credential);
      const first = user.name.split(' ')[0];
      notify(
        isNewUser
          ? `Welcome to ShopSphere, ${first}! We created your account with Google.`
          : user.role === 'seller'
            ? `Welcome back, ${first}! Opening your Seller Center.`
            : `Welcome back, ${first}! Good to see you again.`,
        { title: isNewUser ? 'Signed up with Google' : 'Signed in with Google' },
      );
    } catch (err) {
      setFormError(err.status ? err.message : 'Can’t reach the server. Check your connection and try again.');
      setGoogleBusy(false);
    }
  };

  if (!ready) return <Preloader message="Getting your sign-in ready…" />;

  return (
    <AuthLayout
      image={IMAGE}
      eyebrow={isSeller ? 'ShopSphere Seller Center' : 'Welcome back'}
      heading={isSeller ? 'Your shop, one sign-in away.' : 'Your favourite store, one sign-in away.'}
      text={
        isSeller
          ? 'Manage your products, keep stock up to date and follow every order in your Seller Center.'
          : 'Track orders, save your wishlist and check out faster with your ShopSphere account.'
      }
    >
      <div className="auth__form-head">
        <h1>{isSeller ? 'Sign in to Seller Center' : 'Sign in to your account'}</h1>
        <p>
          {isSeller ? 'New seller? ' : 'New to ShopSphere? '}
          <Link to={isSeller ? '/register?type=seller' : '/register'} state={location.state}>
            {isSeller ? 'Open your shop' : 'Create an account'}
          </Link>
        </p>
      </div>

      <AccountTypeSwitch value={isSeller ? 'seller' : 'buyer'} onChange={setType} disabled={busy} label="Sign in as" />

      {formError ? (
        <div className="form-alert" role="alert">
          <span>{formError}</span>
        </div>
      ) : (
        sessionNotice && (
          <div className="form-alert form-alert--info" role="status">
            <span>
              {sessionNotice === 'revoked'
                ? 'You were signed out of this device. Please sign in again to continue.'
                : 'Your session has expired. Please sign in again to continue.'}
            </span>
          </div>
        )
      )}

      <form className="auth__form" onSubmit={onSubmit} noValidate>
        <FormField
          label="Email address"
          type="email"
          name="email"
          autoComplete="email"
          placeholder={isSeller ? 'Your seller account email' : 'you@example.com'}
          value={form.email}
          onChange={update('email')}
          error={errors.email}
          disabled={busy}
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
          disabled={busy}
          aside={
            <Link to="/forgot-password" className="link-sm" state={{ email: form.email.trim() }}>
              Forgot password?
            </Link>
          }
        />

        <label className="checkbox">
          <input type="checkbox" checked={form.remember} onChange={update('remember')} disabled={busy} />
          <span>Keep me signed in</span>
        </label>

        <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={busy}>
          {submitting ? (
            <>
              <Loader2 size={18} className="spin" /> Signing in…
            </>
          ) : (
            <>{isSeller ? 'Sign in to Seller Center' : 'Sign In'}</>
          )}
        </button>
      </form>

      {/* Google creates shopping accounts only, so the seller tab keeps to email sign-in. */}
      {!isSeller && (
        <div className="auth__alt">
          <div className="auth__divider" role="separator">
            <span>or</span>
          </div>
          <GoogleButton text="signin_with" onCredential={onGoogle} onError={setFormError} disabled={busy} />
          {googleBusy && (
            <p className="auth__google-status" role="status">
              <Loader2 size={15} className="spin" /> Signing you in with Google…
            </p>
          )}
        </div>
      )}

      <p className="auth__legal">
        By continuing you agree to ShopSphere’s <a href="#">Terms of Use</a> and <a href="#">Privacy Policy</a>.
      </p>
    </AuthLayout>
  );
}
