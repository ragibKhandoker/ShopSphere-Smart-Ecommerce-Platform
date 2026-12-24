import {
  ArrowRight,
  BadgeCheck,
  Building2,
  CheckCircle2,
  Loader2,
  LockKeyhole,
  Mail,
  MailCheck,
  Phone,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Store,
  UserRound,
} from 'lucide-react';
import { Fragment, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ApiError } from '../api/client.ts';
import AccountTypeSwitch from '../components/auth/AccountTypeSwitch.tsx';
import AuthLayout from '../components/auth/AuthLayout.jsx';
import FormField from '../components/auth/FormField.jsx';
import GoogleButton from '../components/auth/GoogleButton.tsx';
import PasswordStrength, { isStrongPassword } from '../components/auth/PasswordStrength.jsx';
import ReferralInvitationBanner from '../components/auth/ReferralInvitationBanner.tsx';
import { SellerFloatCards, SellerPerks, SellerSteps } from '../components/auth/SellerShowcase.tsx';
import SignupProgress from '../components/auth/SignupProgress.tsx';
import { SignupFloatCards, SignupPerks, SignupProof } from '../components/auth/SignupShowcase.tsx';
import WelcomeCoupon from '../components/auth/WelcomeCoupon.tsx';
import useReferralInvitation from '../hooks/useReferralInvitation.ts';
import useSignUpPolicies from '../hooks/useSignUpPolicies.ts';
import useWelcomeOffer from '../hooks/useWelcomeOffer.ts';
import Preloader, { usePreloader } from '../components/common/Preloader.tsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useShop } from '../context/ShopContext.tsx';
import type { AccountType, BusinessType, FieldErrors } from '../types/account.ts';
import { readApiError } from '../utils/accountValidation.ts';
import { pendingSignup } from '../utils/pendingSignup.ts';
import { pendingTwoFactor, twoFactorCode } from '../utils/pendingTwoFactor.ts';
import { sized } from '../utils/image.js';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE_RE = /^(?:\+?88)?01[3-9]\d{8}$/;
// Same rule as the backend: letters (any language), marks, numbers, spaces, & ' . -
const SHOP_NAME_RE = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} &'.-]*$/u;

const IMAGES: Record<AccountType, string> = {
  buyer: 'https://images.unsplash.com/photo-1555529669-e69e7aa0ba9a?w=1000&h=1400&fit=crop&auto=format&q=80',
  seller: 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=1000&h=1400&fit=crop&auto=format&q=80',
};

const BUSINESS_TYPES: { value: BusinessType; label: string; hint: string }[] = [
  { value: 'individual', label: 'Individual', hint: 'You sell on your own' },
  { value: 'company', label: 'Registered business', hint: 'Company or trade licence' },
];

interface Form {
  name: string;
  email: string;
  phone: string;
  password: string;
  confirm: string;
  terms: boolean;
  shopName: string;
  businessType: BusinessType;
}

const cleanPhone = (p: string) => p.replace(/[\s-]/g, '');
const shopNameError = (raw: string) => {
  const s = raw.trim().replace(/\s+/g, ' ');
  if (!s) return 'Shop name is required';
  if (s.length < 3 || s.length > 50) return 'Shop name must be 3–50 characters';
  if (!SHOP_NAME_RE.test(s)) return 'Use letters, numbers, spaces, & . - or ’ only';
  return '';
};

// What a Google account already covers.
const FROM_GOOGLE = ['Name', 'Email', 'Password'];

// Checklist shown above the form: which parts of the sign-up are already valid.
const progressSteps = (f: Form, type: AccountType | null, withGoogle: boolean) => {
  const n = f.name.trim();
  const steps = [
    { label: 'Account type', done: type !== null },
    { label: 'Name', done: n.length >= 2 && n.length <= 60 },
    { label: 'Email', done: EMAIL_RE.test(f.email.trim()) },
    { label: 'Password', done: isStrongPassword(f.password) && f.confirm === f.password },
    { label: 'Terms', done: f.terms },
  ];
  if (type === 'seller') {
    steps.splice(2, 0, { label: 'Shop', done: !shopNameError(f.shopName) });
    steps.splice(4, 0, { label: 'Phone', done: PHONE_RE.test(cleanPhone(f.phone)) });
  }
  return withGoogle ? steps.filter((s) => !FROM_GOOGLE.includes(s.label)) : steps;
};

// Same rules as the backend validator, checked here first for instant feedback.
const validate = (f: Form, type: AccountType | null) => {
  const errors: FieldErrors = {};
  if (!type) errors.accountType = 'Choose Buyer or Seller to continue';
  const n = f.name.trim();
  if (!n) errors.name = 'Full name is required';
  else if (n.length < 2 || n.length > 60) errors.name = 'Full name must be 2–60 characters';

  if (type === 'seller') {
    const shop = shopNameError(f.shopName);
    if (shop) errors.shopName = shop;
  }

  if (!f.email.trim()) errors.email = 'Email is required';
  else if (!EMAIL_RE.test(f.email.trim())) errors.email = 'Please enter a valid email address';

  const p = cleanPhone(f.phone);
  if (type === 'seller' && !p) errors.phone = 'Phone number is required for sellers';
  else if (p && !PHONE_RE.test(p)) errors.phone = 'Enter a valid Bangladeshi mobile number (e.g. 017XXXXXXXX)';

  if (!f.password) errors.password = 'Password is required';
  else if (!isStrongPassword(f.password)) errors.password = 'Password doesn’t meet all the requirements below';

  if (!f.confirm) errors.confirm = 'Please confirm your password';
  else if (f.confirm !== f.password) errors.confirm = 'Passwords don’t match';

  if (!f.terms) errors.terms = 'Please read the policies and tick the box';
  return errors;
};

/** The part of the form a new seller still fills in when signing up with Google. */
const validateShop = (f: Form) => {
  const { shopName, phone, terms } = validate(f, 'seller');
  return Object.fromEntries(Object.entries({ shopName, phone, terms }).filter(([, message]) => message)) as FieldErrors;
};

// /register: nothing chosen yet, the visitor picks Buyer or Seller. /register?type=buyer and ?type=seller open with
// that one chosen; clicking it again takes the choice back. One form; the seller version adds shop details,
// makes the phone number required, and the new shop waits for an admin to approve it.
// ?ref=CODE: a friend's referral link (docs/REFERRALS.md).
export default function RegisterPage() {
  const { register, loginWithGoogle } = useAuth();
  const { notify } = useShop();
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const asked = params.get('type');
  const chosen: AccountType | null = asked === 'seller' || asked === 'buyer' ? asked : null;
  // Until one is chosen the page looks like the buyer's.
  const type: AccountType = chosen ?? 'buyer';
  const isSeller = type === 'seller';
  const offer = useWelcomeOffer();
  const { invitation, retry: checkInvitation } = useReferralInvitation(params.get('ref')?.trim() ?? '');
  // "Change email" on the code page comes back here with the earlier details filled in.
  const prefill = (location.state as { prefill?: { name?: string; email?: string; shopName?: string } } | null)?.prefill;

  const [form, setForm] = useState<Form>({
    name: prefill?.name ?? '',
    email: prefill?.email ?? '',
    phone: '',
    password: '',
    confirm: '',
    terms: false,
    shopName: prefill?.shopName ?? '',
    businessType: 'individual',
  });
  const [errors, setErrors] = useState<FieldErrors>({});
  const [formError, setFormError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const busy = submitting || googleBusy;
  // A new seller who chose Google before the shop details were filled in: kept in memory only, until they are.
  const [googleCredential, setGoogleCredential] = useState('');
  const withGoogle = isSeller && googleCredential !== '';
  const googleNotice = useRef<HTMLDivElement>(null);
  // The Google button is at the end of the form, what is left to fill in at its start.
  useEffect(() => {
    if (!googleCredential) return;
    googleNotice.current?.scrollIntoView({ block: 'center' });
    document.querySelector<HTMLInputElement>('.seller-fields input')?.focus({ preventScroll: true });
  }, [googleCredential]);
  const { policies, shownPolicies, reload: loadPolicies } = useSignUpPolicies(isSeller);
  // The tick counts for the policies that were named beside it: other ones (just loaded, for sellers too, a new version)
  // need a new tick.
  const policyKey = policies.map((p) => `${p.slug}@${p.version}`).join(' ');
  useEffect(() => {
    setForm((f) => (f.terms ? { ...f, terms: false } : f));
  }, [policyKey]);
  // Short brand preloader before the form appears; it also fetches the side photo (same size
  // AuthLayout asks for) so the card opens complete.
  const ready = usePreloader(1100, sized(IMAGES[type], 720));

  const setType = (next: AccountType | null) => {
    // Keep the URL in step so the choice survives a refresh and can be linked to.
    const ref = params.get('ref');
    setParams({ ...(next && { type: next }), ...(ref && { ref }) }, { replace: true, state: location.state });
    setErrors({});
    setFormError('');
    setGoogleCredential('');
  };

  const update = (field: keyof Form) => (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    const value = field === 'terms' ? (e.target as HTMLInputElement).checked : e.target.value;
    setForm((f) => ({ ...f, [field]: value }));
    if (errors[field]) setErrors((er) => ({ ...er, [field]: '' }));
    setFormError('');
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (withGoogle) {
      const missing = validateShop(form);
      setErrors(missing);
      if (!Object.keys(missing).length) await onGoogle(googleCredential);
      return;
    }

    const found = validate(form, chosen);
    setErrors(found);
    // The cards are above the form, maybe out of view: focus brings them back.
    if (found.accountType) document.querySelector<HTMLButtonElement>('.type-switch__option')?.focus();
    if (Object.keys(found).length) return;

    setSubmitting(true);
    setFormError('');
    const name = form.name.trim();
    const shopName = form.shopName.trim().replace(/\s+/g, ' ');
    try {
      // No account yet: the server emails a 6-digit code, and the account is created on the
      // next page once that code is entered.
      const { verification } = await register({
        name,
        email: form.email.trim(),
        phone: cleanPhone(form.phone),
        password: form.password,
        confirmPassword: form.confirm,
        accountType: type,
        ...(isSeller && { shopName, businessType: form.businessType }),
        // Exactly the versions the ticked box linked to.
        ...(policies.length > 0 && { acceptedPolicies: policies.map(({ slug, version }) => ({ slug, version })) }),
      });
      pendingSignup.save(verification, { name, accountType: type, ...(isSeller && { shopName }) });
      notify(`We’ve sent a 6-digit code to ${verification.email}.`, { title: 'Check your email', variant: 'info' });
      // Keep where they came from, so they land back there once verified.
      const { prefill: _drop, ...state } = (location.state as Record<string, unknown> | null) ?? {};
      navigate('/verify-email', { state });
    } catch (err) {
      const { message, fields } = readApiError(err);
      // A policy was published or changed since the form was opened: show it, and let them tick the box again.
      if (err instanceof ApiError && err.code === 'POLICY_NOT_ACCEPTED') {
        setForm((f) => ({ ...f, terms: false }));
        loadPolicies();
      }
      // The server calls the confirmation field confirmPassword; the form calls it confirm.
      const { confirmPassword, ...rest } = fields;
      setErrors(confirmPassword ? { ...rest, confirm: confirmPassword } : rest);
      setFormError(message);
      setSubmitting(false);
    }
  };

  const onGoogle = async (credential: string) => {
    if (busy) return;
    setGoogleBusy(true);
    setFormError('');
    // Sellers who have an account are signed in whatever the form says; the shop details are for a new one.
    const missing = isSeller ? validateShop(form) : {};
    const complete = Object.keys(missing).length === 0;
    try {
      const result = await loginWithGoogle(credential, {
        loginAs: isSeller ? 'seller' : 'customer',
        ...(isSeller &&
          complete && {
            seller: {
              shopName: form.shopName.trim().replace(/\s+/g, ' '),
              phone: cleanPhone(form.phone),
              businessType: form.businessType,
              ...(policies.length > 0 && { acceptedPolicies: policies.map(({ slug, version }) => ({ slug, version })) }),
            },
          }),
      });
      if (result.challenge) {
        // They already have an account, and it uses two-step sign-in.
        pendingTwoFactor.save(twoFactorCode(result.challenge), type);
        navigate('/verify-identity', { state: location.state });
        return;
      }
      const { user, isNewUser, welcomeCoupon, referralCoupon } = result;
      if (isNewUser && user.role === 'seller') {
        notify(`Welcome, ${user.name.split(' ')[0]}. We’ll review ${user.seller?.shopName ?? 'your shop'} and let you know here.`, {
          title: 'Seller account created',
        });
        return;
      }
      if (isNewUser || welcomeCoupon || referralCoupon) return; // the welcome dialog greets them instead
      const first = user.name.split(' ')[0];
      notify(
        isNewUser
          ? `Welcome to ShopSphere, ${first}! Your account is ready.`
          : `Welcome back, ${first}! You already had an account, so we signed you in.`,
        { title: isNewUser ? 'Signed up with Google' : 'Signed in with Google' },
      );
    } catch (err) {
      const { message, fields } = readApiError(err);
      const code = err instanceof ApiError ? err.code : undefined;
      setGoogleBusy(false);
      if (code === 'SELLER_DETAILS_REQUIRED') {
        // Not a mistake: the notice above the form says what is left.
        setGoogleCredential(credential);
        setErrors(missing);
        return;
      }
      if (code === 'SHOP_NAME_TAKEN' || code === 'POLICY_NOT_ACCEPTED') {
        setGoogleCredential(credential);
        setErrors(fields);
        if (code === 'POLICY_NOT_ACCEPTED') {
          setForm((f) => ({ ...f, terms: false }));
          loadPolicies();
        }
      } else if (code === 'GOOGLE_SIGN_IN_FAILED' || code === 'WRONG_ACCOUNT_TYPE' || code === 'ACCOUNT_EXISTS') {
        // Google's proof lasts an hour, or this account can't be used here: back to the button.
        setGoogleCredential('');
      }
      setFormError(message);
    }
  };

  if (!ready) return <Preloader message={isSeller ? 'Preparing your seller sign-up…' : 'Preparing your sign-up…'} />;

  return (
    <AuthLayout
      variant="signup"
      image={IMAGES[type]}
      eyebrow={isSeller ? 'ShopSphere Seller Center' : offer ? 'Welcome gift inside' : 'Join ShopSphere'}
      heading={
        isSeller ? (
          <>
            Grow your business. <span className="auth__highlight">Sell across Bangladesh.</span>
          </>
        ) : (
          <>
            Shop smarter. <span className="auth__highlight">Save from day one.</span>
          </>
        )
      }
      text={
        isSeller
          ? 'Open your shop in minutes. List products, manage stock and follow every order from one place.'
          : 'Members get early access to sales, saved addresses and one-tap checkout.'
      }
      asideDecor={isSeller ? <SellerFloatCards /> : <SignupFloatCards />}
      asideExtra={
        isSeller ? (
          <>
            <SellerSteps />
            <SellerPerks />
          </>
        ) : (
          <>
            {offer && <WelcomeCoupon offer={offer} />}
            <SignupProof />
            <SignupPerks />
          </>
        )
      }
    >
      <div className="auth__form-head">
        <span className="auth__badge">
          {isSeller ? (
            <>
              <Store size={14} aria-hidden="true" /> Free to join · reviewed by our team
            </>
          ) : (
            <>
              <Sparkles size={14} aria-hidden="true" /> Free forever · takes 30 seconds
            </>
          )}
        </span>
        <h1>{isSeller ? 'Open your seller account' : 'Create your account'}</h1>
        <p>
          Already have an account?{' '}
          <Link to={isSeller ? '/login?type=seller' : '/login'} state={location.state}>
            Sign in
          </Link>
        </p>
      </div>

      <ReferralInvitationBanner invitation={invitation} onRetry={checkInvitation} />

      <AccountTypeSwitch value={chosen} onChange={setType} onClear={() => setType(null)} error={errors.accountType} disabled={busy} label="Sign up as" />

      <SignupProgress steps={progressSteps(form, chosen, withGoogle)} />

      {formError && (
        <div className="form-alert" role="alert">
          <span>{formError}</span>
        </div>
      )}

      <form className="auth__form" onSubmit={onSubmit} noValidate>
        {withGoogle && (
          <div className="seller-note" role="status" ref={googleNotice}>
            <CheckCircle2 size={16} aria-hidden="true" />
            <span>
              <strong>Google account connected.</strong> Your name and email come from Google. Add your shop details to finish.{' '}
              <button
                type="button"
                className="seller-note__action"
                disabled={busy}
                onClick={() => {
                  setGoogleCredential('');
                  setErrors({});
                  setFormError('');
                }}
              >
                Use email instead
              </button>
            </span>
          </div>
        )}
        {isSeller && (
          <fieldset className="seller-fields">
            <legend>
              <Building2 size={16} aria-hidden="true" /> Shop details
            </legend>
            <FormField
              label="Shop name"
              name="shopName"
              autoComplete="organization"
              placeholder="e.g. Gadget House BD"
              icon={Store}
              value={form.shopName}
              onChange={update('shopName')}
              error={errors.shopName}
              hint="Shoppers see this on your products. You can change it later."
              disabled={busy}
              maxLength={50}
              autoFocus
            />
            <div className="field">
              <div className="field__label-row">
                <span className="biz-type__label" id="business-type-label">
                  Business type
                </span>
              </div>
              <div className="biz-type" role="radiogroup" aria-labelledby="business-type-label">
                {BUSINESS_TYPES.map((b) => (
                  <label key={b.value} className={`biz-type__option ${form.businessType === b.value ? 'is-active' : ''}`}>
                    <input
                      type="radio"
                      name="businessType"
                      value={b.value}
                      checked={form.businessType === b.value}
                      onChange={() => setForm((f) => ({ ...f, businessType: b.value }))}
                      disabled={busy}
                    />
                    <strong>{b.label}</strong>
                    <small>{b.hint}</small>
                  </label>
                ))}
              </div>
            </div>
          </fieldset>
        )}

        {!withGoogle && (
          <FormField
            label={isSeller ? 'Your full name' : 'Full name'}
            name="name"
            autoComplete="name"
            placeholder="John Doe"
            icon={UserRound}
            value={form.name}
            onChange={update('name')}
            error={errors.name}
            disabled={busy}
            autoFocus={chosen === 'buyer'}
          />
        )}
        <div className={withGoogle ? undefined : 'auth__row'}>
          {!withGoogle && (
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
          )}
          <FormField
            label={
              isSeller ? (
                'Phone'
              ) : (
                <>
                  Phone <span className="field__optional">(optional)</span>
                </>
              )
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
        {!withGoogle && (
          <>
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
          </>
        )}
        <div>
          <label className={`checkbox ${errors.terms ? 'checkbox--error' : ''}`}>
            <input type="checkbox" checked={form.terms} onChange={update('terms')} disabled={busy} />
            <span>
              {policies.length ? 'I agree to the ' : 'I have read the '}
              {shownPolicies.map((p, i) => (
                <Fragment key={p.path}>
                  {i > 0 && (i === shownPolicies.length - 1 ? ' and ' : ', ')}
                  <Link to={p.path} target="_blank">
                    {p.title}
                  </Link>
                </Fragment>
              ))}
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
              <Loader2 size={18} className="spin" /> Sending your verification code…
            </>
          ) : withGoogle && googleBusy ? (
            <>
              <Loader2 size={18} className="spin" /> Creating your seller account…
            </>
          ) : (
            <>
              {isSeller ? 'Create seller account' : 'Create my account'} <ArrowRight size={18} className="auth__submit-arrow" />
            </>
          )}
        </button>

        {/* Google needs to know which kind of account to open, so only once one is chosen. */}
        {chosen && !withGoogle && (
          <>
            <div className="auth__divider" role="separator">
              <span>or</span>
            </div>
            <GoogleButton onCredential={onGoogle} onError={setFormError} disabled={busy} />
            {googleBusy && (
              <p className="auth__google-status" role="status">
                <Loader2 size={15} className="spin" /> Signing you in with Google…
              </p>
            )}
            {isSeller && <p className="auth__google-note">New with Google? We’ll only need your shop details and phone number.</p>}
          </>
        )}

        {isSeller ? (
          <p className="seller-note">
            <ShieldCheck size={16} aria-hidden="true" />
            <span>
              After you sign up, an admin reviews your shop. You can set up your shop right away and start listing
              products as soon as it’s approved.
            </span>
          </p>
        ) : (
          <p className="auth__google-note">
            {chosen === 'buyer' && policies.length > 0 && 'New with Google? We’ll ask you to review and accept our policies once you’re signed in. '}
            See our <Link to="/terms-and-conditions">Terms &amp; Conditions</Link> and <Link to="/privacy-policy">Privacy Policy</Link>.
          </p>
        )}

        <ul className="auth__trust">
          <li>
            <ShieldCheck size={15} aria-hidden="true" /> Encrypted &amp; private
          </li>
          <li>
            <MailCheck size={15} aria-hidden="true" /> No spam, ever
          </li>
          <li>
            {isSeller ? <BadgeCheck size={15} aria-hidden="true" /> : <RotateCcw size={15} aria-hidden="true" />}{' '}
            {isSeller ? 'Free to join' : '7-day easy returns'}
          </li>
        </ul>
      </form>
    </AuthLayout>
  );
}
