import { ArrowLeft, CheckCircle2, MailCheck, ShieldCheck, ShoppingBag } from 'lucide-react';
import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import AuthLayout from '../components/auth/AuthLayout.jsx';
import TwoFactorCodeForm from '../components/auth/TwoFactorCodeForm.tsx';
import { useAuth } from '../context/AuthContext.jsx';
import { useShop } from '../context/ShopContext.tsx';
import type { PendingTwoFactor } from '../types/account.ts';
import { closedAccountRefusal } from '../utils/pendingRestore.ts';
import { pendingTwoFactor } from '../utils/pendingTwoFactor.ts';
import { signInGreeting } from '../utils/signInGreeting.ts';

const IMAGE = 'https://images.unsplash.com/photo-1441986300917-64674bd600d8?w=1000&h=1400&fit=crop&auto=format&q=80';
const NEXT = { buyer: 'Continue shopping', seller: 'Open your Seller Center', admin: 'Open your dashboard' };

// Step 2 of signing in to an account with two-step sign-in: the password was right, now the emailed code.
// Nobody is signed in until the server accepts it; GuestRoute then goes where the user was heading.
export default function TwoFactorPage() {
  const { verifyTwoFactor } = useAuth();
  const { notify } = useShop();
  const navigate = useNavigate();
  const location = useLocation();
  const [pending, setPending] = useState<PendingTwoFactor | null>(() => pendingTwoFactor.get());

  if (!pending) return <Navigate to="/login" replace state={location.state} />;
  const { signInType } = pending;

  const backToLogin = () => {
    pendingTwoFactor.clear();
    navigate(signInType === 'buyer' ? '/login' : `/login?type=${signInType}`, { replace: true, state: location.state });
  };

  const submit = async (code: string) => {
    let user;
    try {
      user = await verifyTwoFactor({ challengeToken: pending.challengeToken, code });
    } catch (err) {
      // The account is closed and waiting for deletion: the code proved who they are, offer to keep it.
      if (!closedAccountRefusal(err)) throw err;
      pendingTwoFactor.clear();
      navigate('/restore-account', { replace: true, state: location.state });
      return;
    }
    pendingTwoFactor.clear();
    notify(...signInGreeting(user, signInType));
  };

  return (
    <AuthLayout
      image={IMAGE}
      eyebrow="Two-step sign-in"
      heading="One more step keeps your account yours."
      text="Even someone who knows your password can’t get in without the code from your email."
      asideExtra={
        <ol className="verify-steps">
          <li className="is-done">
            <CheckCircle2 size={18} aria-hidden="true" /> First step done
          </li>
          <li className="is-current">
            <MailCheck size={18} aria-hidden="true" /> Enter the code from your email
          </li>
          <li>
            <ShoppingBag size={18} aria-hidden="true" /> {NEXT[signInType]}
          </li>
        </ol>
      }
    >
      <div className="auth__form-head verify-head">
        <span className="verify-head__icon" aria-hidden="true">
          <ShieldCheck size={28} />
        </span>
        <h1>Verify Your Identity</h1>
        <p>
          We sent a {pending.codeLength}-digit code to your registered email{' '}
          <strong className="verify-head__email">{pending.email}</strong>. Enter it to finish signing in.
        </p>
      </div>

      <TwoFactorCodeForm
        sent={pending}
        onSentChange={(sent) => setPending(pendingTwoFactor.save(sent, signInType))}
        onSubmit={submit}
        submitLabel="Verify"
        onRestart={backToLogin}
        restartLabel="Sign in again"
      />

      <p className="reset-back">
        <button type="button" onClick={backToLogin}>
          <ArrowLeft size={16} aria-hidden="true" /> Back to login
        </button>
      </p>
    </AuthLayout>
  );
}
