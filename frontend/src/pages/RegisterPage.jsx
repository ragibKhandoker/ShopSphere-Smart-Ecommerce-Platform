import { ArrowRight, Loader2, LockKeyhole, Mail, MailCheck, Phone, RotateCcw, ShieldCheck, Sparkles, UserRound } from 'lucide-react';
import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import AuthLayout from '../components/auth/AuthLayout.jsx';
import FormField from '../components/auth/FormField.jsx';
import GoogleButton from '../components/auth/GoogleButton.tsx';
import PasswordStrength, { isStrongPassword } from '../components/auth/PasswordStrength.jsx';
import SignupProgress from '../components/auth/SignupProgress.tsx';
import { SignupFloatCards, SignupPerks, SignupProof } from '../components/auth/SignupShowcase.tsx';
import WelcomeCoupon from '../components/auth/WelcomeCoupon.tsx';
import Preloader, { usePreloader } from '../components/common/Preloader.tsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useShop } from '../context/ShopContext.tsx';
import { sized } from '../utils/image.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^(?:\+?88)?01[3-9]\d{8}$/;
const IMAGE = 'https://images.unsplash.com/photo-1555529669-e69e7aa0ba9a?w=1000&h=1400&fit=crop&auto=format&q=80';

// Checklist shown above the form: which parts of the sign-up are already valid.
const progressSteps = ({ name, email, password, confirm, terms }) => {
  const n = name.trim();
  return [
    { label: 'Name', done: n.length >= 2 && n.length <= 60 },
    { label: 'Email', done: EMAIL_RE.test(email.trim()) },
    { label: 'Password', done: isStrongPassword(password) && confirm === password },
    { label: 'Terms', done: terms },
  ];
};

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
  const { register, loginWithGoogle } = useAuth();
  const { notify } = useShop();
  const location = useLocation();

  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', confirm: '', terms: false });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const busy = submitting || googleBusy;
  // Short brand preloader before the form appears; it also fetches the side photo (same size
  // AuthLayout asks for) so the card opens complete.
  const ready = usePreloader(1100, sized(IMAGE, 720));

  const update = (field) => (e) => {
    const value = field === 'terms' ? e.target.checked : e.target.value;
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
      const user = await register({
        name: form.name.trim(),
        email: form.email.trim(),
        phone: form.phone.replace(/[\s-]/g, ''),
        password: form.password,
      });
      notify(`Welcome to ShopSphere, ${user.name.split(' ')[0]}! Your account is ready.`, {
        title: 'Signed up successfully',
      });
      // GuestRoute redirects back to where the user came from as soon as they're signed in.
    } catch (err) {
      setErrors(err.errors || {});
      setFormError(err.status ? err.message : 'Can’t reach the server. Check your connection and try again.');
      setSubmitting(false);
    }
  };

  const onGoogle = async (credential) => {
    if (busy) return;
    setGoogleBusy(true);
    setFormError('');
    try {
      const { user, isNewUser } = await loginWithGoogle(credential);
      const first = user.name.split(' ')[0];
      notify(
        isNewUser ? `Welcome to ShopSphere, ${first}! Your account is ready.` : `Welcome back, ${first}! You already had an account, so we signed you in.`,
        { title: isNewUser ? 'Signed up with Google' : 'Signed in with Google' },
      );
      // GuestRoute redirects once the user is signed in.
    } catch (err) {
      setFormError(err.status ? err.message : 'Can’t reach the server. Check your connection and try again.');
      setGoogleBusy(false);
    }
  };

  if (!ready) return <Preloader message="Preparing your sign-up…" />;

  return (
    <AuthLayout
      variant="signup"
      image={IMAGE}
      eyebrow="Welcome gift inside"
      heading={
        <>
          Shop smarter. <span className="auth__highlight">Save from day one.</span>
        </>
      }
      text="Members get early access to sales, saved addresses and one-tap checkout."
      asideDecor={<SignupFloatCards />}
      asideExtra={
        <>
          <WelcomeCoupon code="SPHERE500" amount="৳500" note="On your first order, for new members" />
          <SignupProof />
          <SignupPerks />
        </>
      }
    >
      <div className="auth__form-head">
        <span className="auth__badge">
          <Sparkles size={14} aria-hidden="true" /> Free forever · takes 30 seconds
        </span>
        <h1>Create your account</h1>
        <p>
          Already have an account? <Link to="/login" state={location.state}>Sign in</Link>
        </p>
      </div>

      <SignupProgress steps={progressSteps(form)} />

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
          icon={UserRound}
          value={form.name}
          onChange={update('name')}
          error={errors.name}
          disabled={busy}
          autoFocus
        />
        <div className="auth__row">
          <FormField
            label="Email address"
            type="email"
            name="email"
            autoComplete="email"
            placeholder="you@example.com"
          icon={Mail}
            value={form.email}
            onChange={update('email')}
            error={errors.email}
            disabled={busy}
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
          icon={Phone}
            value={form.phone}
            onChange={update('phone')}
            error={errors.phone}
            disabled={busy}
          />
        </div>
        <div className="auth__row">
          <FormField
            label="Password"
            type="password"
            name="password"
            autoComplete="new-password"
            placeholder="Create a password"
          icon={LockKeyhole}
            value={form.password}
            onChange={update('password')}
            error={errors.password}
            disabled={busy}
          />
          <FormField
            label="Confirm password"
            type="password"
            name="confirm"
            autoComplete="new-password"
            placeholder="Re-enter password"
          icon={LockKeyhole}
            value={form.confirm}
            onChange={update('confirm')}
            error={errors.confirm}
            disabled={busy}
          />
        </div>
        <PasswordStrength password={form.password} />
        <div>
          <label className={`checkbox ${errors.terms ? 'checkbox--error' : ''}`}>
            <input type="checkbox" checked={form.terms} onChange={update('terms')} disabled={busy} />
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

        <button type="submit" className="btn btn--primary btn--block auth__submit" disabled={busy}>
          {submitting ? (
            <>
              <Loader2 size={18} className="spin" /> Creating account…
            </>
          ) : (
            <>
              Create my account <ArrowRight size={18} className="auth__submit-arrow" />
            </>
          )}
        </button>

        <div className="auth__divider" role="separator">
          <span>or</span>
        </div>
        <GoogleButton onCredential={onGoogle} onError={setFormError} disabled={busy} />
        {googleBusy && (
          <p className="auth__google-status" role="status">
            <Loader2 size={15} className="spin" /> Signing you in with Google…
          </p>
        )}
        <p className="auth__google-note">
          By continuing with Google, you agree to our <a href="#">Terms of Use</a> and <a href="#">Privacy Policy</a>.
        </p>

        <ul className="auth__trust">
          <li>
            <ShieldCheck size={15} aria-hidden="true" /> Encrypted &amp; private
          </li>
          <li>
            <MailCheck size={15} aria-hidden="true" /> No spam, ever
          </li>
          <li>
            <RotateCcw size={15} aria-hidden="true" /> 7-day easy returns
          </li>
        </ul>
      </form>
    </AuthLayout>
  );
}
