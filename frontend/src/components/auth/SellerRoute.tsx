import { Store } from 'lucide-react';
import { Link, Outlet } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';

// Seller Center pages. Use inside <ProtectedRoute>, so the user is already signed in.
// The backend checks the seller role (and approval) again on every request.
export default function SellerRoute() {
  const { user } = useAuth();
  if (user?.role === 'seller') return <Outlet />;
  return (
    <div className="acc-panel">
      <div className="acc-empty">
        <span className="acc-empty__icon" aria-hidden="true">
          <Store size={26} />
        </span>
        <strong>For sellers only</strong>
        <p>The Seller Center is for seller accounts. To sell on ShopSphere, open a seller account with another email.</p>
        <Link to="/account" className="btn btn--primary">
          Back to my account
        </Link>
      </div>
    </div>
  );
}
