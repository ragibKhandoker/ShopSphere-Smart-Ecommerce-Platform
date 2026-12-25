import { Loader2 } from 'lucide-react';
import { useCallback, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { SignInTypeSwitch } from '../components/auth/AccountTypeSwitch.tsx';
import AuthLayout from '../components/auth/AuthLayout.jsx';
import FormField from '../components/auth/FormField.jsx';
import GoogleButton from '../components/auth/GoogleButton.tsx';
import SignInPausedNotice from '../components/auth/SignInPausedNotice.tsx';
import Preloader, { usePreloader } from '../components/common/Preloader.tsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useShop } from '../context/ShopContext.tsx';
import { sized } from '../utils/image.js';
import { pendingSignup } from '../utils/pendingSignup.ts';
import { pendingTwoFactor, twoFactorCode } from '../utils/pendingTwoFactor.ts';
import { newSellerGreeting, signInGreeting } from '../utils/signInGreeting.ts';
import { toast } from '../utils/toast.ts';
import { signInPause } from '../utils/signInPause.ts';
import { closedAccountRefusal } from '../utils/pendingRestore.ts';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const IMAGE = 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=1000&h=1400&fit=crop&auto=format&q=80';

// The page's wording for each "Sign in as" option.
const COPY = {
  buyer: {
    eyebrow: 'Welcome back',
    heading: 'Your favourite store, one sign-in away.',
    text: 'Track orders, save your wishlist and check out faster with your ShopSphere account.',
    title: 'Sign in to your account',
    placeholder: 'you@example.com',
    submit: 'Sign In',
  },
  seller: {
    eyebrow: 'ShopSphere Seller Center',
    heading: 'Your shop, one sign-in away.',
    text: 'Manage your products, keep stock up to date and follow every order in your Seller Center.',
    title: 'Sign in to Seller Center',
    placeholder: 'Your seller account email',
    submit: 'Sign in to Seller Center',
  },
  admin: {
    eyebrow: 'ShopSphere Admin',
    heading: 'The whole store, under control.',
    text: 'Follow sales, manage products and orders, and review new sellers from one dashboard.',
    title: 'Sign in as admin',
    placeholder: 'Your admin email',
    submit: 'Sign in as admin',
  },
};

const validate = ({ email, password }, chosen) => {
  const errors = {};
  if (!chosen) errors.accountType = 'Choose Buyer, Seller or Admin to continue';
  if (!email.trim()) errors.email = 'Email is required';
  else if (!EMAIL_RE.test(email.trim())) errors.email = 'Please enter a valid email address';
  if (!password) errors.password = 'Password is required';
  return errors;
};

const AdminPerks = () => (
  <ul className="auth__perks">
    <li>Live sales and order figures</li>
    <li>Products, stock and photos</li>
    <li>Orders and seller approvals</li>
  </ul>
);

// /login: nothing chosen yet, the visitor picks Buyer, Seller or Admin. /login?type=buyer, seller or admin opens with
// that one chosen; clicking it again takes the choice back.
export default function LoginPage() {
  const { login, loginWithGoogle, sessionNotice } = useAuth();
  const { notify } = useShop();
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  // Sets the page's wording, and which accounts may sign in: the server refuses any other kind.
  const chosen = ['buyer', 'seller', 'admin'].includes(params.get('type')) ? params.get('type') : null;
  // Until one is chosen the page looks like the buyer's.
  const type = chosen ?? 'buyer';
  const isSeller = type === 'seller';
  const isAdmin = type === 'admin';
  const copy = COPY[type];
  const setType = (next) => {
    setFormError('');
    setErrors((er) => ({ ...er, accountType: '' }));
    setParams(next ? { type: next } : {}, { replace: true, state: location.state });
  };

  // Coming back from "forgot password": the email is filled in.
  const [pause, setPause] = useState(() => signInPause.get());
  const [form, setForm] = useState(() => ({ email: location.state?.email ?? pause?.email ?? '', password: '', remember: true }));
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const busy = submitting || googleBusy;
  // Too many wrong passwords. Only for that account: another email can still sign in.
  const paused = pause !== null && pause.email === form.email.trim().toLowerCase();
  const [pauseOver, setPauseOver] = useState(false);
  const endPause = useCallback(() => {
    signInPause.clear();
    setPause(null);
    setPauseOver(true);
  }, []);
  // Short brand preloader before the form appears; it also fetches the side photo (same size
  // AuthLayout asks for) so the card opens complete.
  const ready = usePreloader(1100, sized(IMAGE, 720));

  // In the form, and as a toast: on a phone the form's alert can be off the screen.
  const failed = (message) => {
    setFormError(message);
    toast.error(message, { id: 'sign-in', title: 'Couldn’t sign you in', quiet: true });
  };

  const update = (field) => (e) => {
    const value = field === 'remember' ? e.target.checked : e.target.value;
    setForm((f) => ({ ...f, [field]: value }));
    if (errors[field]) setErrors((er) => ({ ...er, [field]: '' }));
    setFormError('');
  };

  // The account uses two-step sign-in: nobody is signed in until the emailed code is entered there.
  const askForCode = (challenge) => {
    pendingTwoFactor.save(twoFactorCode(challenge), type);
    navigate('/verify-identity', { state: location.state });
  };

  const onSubmit = async (e) => {
    e.preventDefault();
    if (busy || paused) return;

    const found = validate(form, chosen);
    setErrors(found);
    if (found.accountType) document.querySelector('.type-switch__option')?.focus();
    if (Object.keys(found).length) return;

    setSubmitting(true);
    setFormError('');
    setPauseOver(false);
    try {
      const { user, challenge } = await login({ email: form.email.trim(), password: form.password, remember: form.remember, loginAs: type === 'buyer' ? 'customer' : type });
      toast.dismiss('sign-in');
      if (challenge) return askForCode(challenge);
      notify(...signInGreeting(user));
      // GuestRoute redirects as soon as they're signed in: sellers to the Seller Center,
      // everyone else back to where they came from.
    } catch (err) {
      // A closed account waiting for deletion: offer to keep it.
      if (closedAccountRefusal(err)) {
        navigate('/restore-account', { state: location.state });
        return;
      }
      // Signed up but never entered the email code: finish that first.
      if (err.code === 'EMAIL_NOT_VERIFIED' && err.data?.verification) {
        const v = err.data.verification;
        pendingSignup.save(v, { name: v.name, accountType: v.role === 'seller' ? 'seller' : 'buyer' });
        notify(err.message, { title: 'Verify your email to continue', variant: 'info', duration: 6000 });
        navigate('/verify-email', { state: location.state });
        return;
      }
      setSubmitting(false);
      if (err.code === 'ACCOUNT_TEMPORARILY_LOCKED') {
        setPause(signInPause.save(form.email, err.data.retryAfter ?? 60));
        setForm((f) => ({ ...f, password: '' }));
        return;
      }
      setErrors(err.errors || {});
      const left = err.code === 'INVALID_CREDENTIALS' ? err.data.attemptsLeft : undefined;
      // Said when it starts to matter. The same for emails without an account.
      const warning = left === 1 || left === 2 ? `. ${left} more ${left === 1 ? 'try' : 'tries'} before sign-in is paused for a while.` : '';
      failed(err.status ? err.message + warning : 'Can’t reach the server. Check your connection and try again.');
    }
  };

  // Google sign-in: signs in an existing account (linked by its verified email) or creates a
  // new one of the chosen type. GuestRoute then redirects, exactly as after a password sign-in.
  const onGoogle = async (credential) => {
    if (busy) return;
    setGoogleBusy(true);
    setFormError('');
    try {
      const { user, challenge, isNewUser, welcomeCoupon, referralCoupon } = await loginWithGoogle(credential, isSeller ? 'seller' : 'customer');
      if (!challenge && isNewUser && user.role === 'seller') return void notify(...newSellerGreeting(user));
      if (challenge) return askForCode(challenge);
      if (isNewUser || welcomeCoupon || referralCoupon) return; // the welcome dialog greets them instead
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
      if (closedAccountRefusal(err)) {
        navigate('/restore-account', { state: location.state });
        return;
      }
      failed(err.status ? err.message : 'Can’t reach the server. Check your connection and try again.');
      setGoogleBusy(false);
    }
  };

  if (!ready) return <Preloader message="Getting your sign-in ready…" />;

  return (
    <AuthLayout
      image={IMAGE}
      eyebrow={copy.eyebrow}
      heading={copy.heading}
      text={copy.text}
      asideExtra={isAdmin ? <AdminPerks /> : undefined}
    >
      <div className="auth__form-head">
        <h1>{copy.title}</h1>
        {isAdmin ? (
          <p>For store administrators only.</p>
        ) : (
          <p>
            {isSeller ? 'New seller? ' : 'New to ShopSphere? '}
            <Link to={isSeller ? '/register?type=seller' : '/register'} state={location.state}>
              {isSeller ? 'Open your shop' : 'Create an account'}
            </Link>
          </p>
        )}
      </div>

      <SignInTypeSwitch value={chosen} onChange={setType} onClear={() => setType(null)} error={errors.accountType} disabled={busy} label="Sign in as" />

      {paused ? (
        <SignInPausedNotice key={pause.until} until={pause.until} onEnd={endPause}>
          {!isAdmin && (
            <>
              , or{' '}
              <Link to="/forgot-password" state={{ email: form.email.trim() }}>
                reset your password
              </Link>{' '}
              to sign in right away.
            </>
          )}
        </SignInPausedNotice>
      ) : pauseOver && !formError ? (
        <div className="form-alert form-alert--info" role="status">
          <span>You can try your password again now.</span>
        </div>
      ) : formError ? (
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
          placeholder={copy.placeholder}
          value={form.email}
          onChange={update('email')}
          error={errors.email}
          disabled={busy}
          autoFocus={chosen !== null}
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
            // Admin passwords aren't reset by email (see docs/AUTHENTICATION.md).
            !isAdmin && (
              <Link to="/forgot-password" className="link-sm" state={{ email: form.email.trim() }}>
                Forgot password?
              </Link>
            )
          }
        />

        <label className="checkbox">
          <input type="checkbox" checked={form.remember} onChange={update('remember')} disabled={busy} />
          <span>Keep me signed in</span>
        </label>

        <button type="submit" className="btn btn--primary btn--lg btn--block" disabled={busy || paused}>
          {submitting ? (
            <>
              <Loader2 size={18} className="spin" /> Signing in…
            </>
          ) : (
            copy.submit
          )}
        </button>
      </form>

      {/* Google needs to know which kind of account, so only once one is chosen. Admins sign in with their password only. */}
      {chosen && !isAdmin && (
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
        See our <Link to="/terms-and-conditions">Terms &amp; Conditions</Link> and <Link to="/privacy-policy">Privacy Policy</Link>.
      </p>
    </AuthLayout>
  );
}
