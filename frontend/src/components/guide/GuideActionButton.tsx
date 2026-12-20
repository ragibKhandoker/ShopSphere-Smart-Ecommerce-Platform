import { ArrowRight, Info } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { useShop } from '../../context/ShopContext.tsx';
import type { GuideAction } from '../../data/guides.ts';

const Hint = ({ children }: { children: string }) => (
  <p className="hiw-action__hint">
    <Info size={15} aria-hidden="true" /> <span>{children}</span>
  </p>
);

// The button of a step: the real page for it, as far as this visitor can use it. Pages check the role themselves;
// this only avoids sending people to a page that is closed to them.
export default function GuideActionButton({ action }: { action: GuideAction }) {
  const { user } = useAuth();
  const { cartCount, setCartOpen } = useShop();
  const location = useLocation();

  const link = (to: string, label: string, hint = '', state?: object) => (
    <div className="hiw-action">
      <Link to={to} state={state} className="btn btn--accent">
        {label} <ArrowRight size={17} aria-hidden="true" />
      </Link>
      {hint && <Hint>{hint}</Hint>}
    </div>
  );

  switch (action.kind) {
    case 'register':
      // Comes back to the guide with the new account.
      if (!user) return link(action.seller ? '/register?type=seller' : '/register', action.label, '', { from: location });
      if (!action.seller) return link('/account', 'Go to My Account', 'You already have an account, so this step is done.');
      if (user.role === 'seller') return link('/seller', 'Go to Seller Center', 'You already have a seller account, so this step is done.');
      return (
        <div className="hiw-action">
          <Hint>You are signed in with an account that can’t sell. To open a shop, sign out and register as a seller with another email address.</Hint>
        </div>
      );
    case 'cart':
      return (
        <div className="hiw-action">
          <button type="button" className="btn btn--accent" onClick={() => setCartOpen(true)} aria-haspopup="dialog">
            {action.label} <ArrowRight size={17} aria-hidden="true" />
          </button>
          {cartCount === 0 && <Hint>Your cart is still empty.</Hint>}
        </div>
      );
    case 'checkout':
      return cartCount > 0
        ? link('/checkout', 'Continue to Checkout', user ? '' : 'You’ll sign in first, and then go straight to the checkout.')
        : link('/shop', action.label, 'Your cart is still empty. The checkout opens once there is something in it.');
    case 'shop':
      if (user && user.role !== 'seller') {
        return (
          <div className="hiw-action">
            <Hint>This page is in the Seller Center, which is for seller accounts.</Hint>
          </div>
        );
      }
      if (user && action.needsApproval && user.seller?.status !== 'approved') return link('/seller', 'Go to Seller Center', 'This opens as soon as your shop is approved.');
      return link(action.to, action.label, user ? '' : 'You’ll sign in with your seller account first, and then go straight there.');
    default:
      return link(action.to, action.label, action.needsAccount && !user ? 'You’ll sign in first, and then go straight there.' : '');
  }
}
