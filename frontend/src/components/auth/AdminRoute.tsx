import { ShieldAlert } from 'lucide-react';
import { Link, Outlet } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';

// Pages for admins only. Use inside <ProtectedRoute>, so the user is already signed in.
// The backend checks the role again on every admin request; this only hides the page.
export default function AdminRoute() {
  const { user } = useAuth();
  if (user?.role === 'admin') return <Outlet />;
  return (
    <div className="acc-panel">
      <div className="acc-empty">
        <span className="acc-empty__icon" aria-hidden="true">
          <ShieldAlert size={26} />
        </span>
        <strong>Admins only</strong>
        <p>This page is for store administrators. Your account doesn’t have access to it.</p>
        <Link to="/account" className="btn btn--primary">
          Back to my account
        </Link>
      </div>
    </div>
  );
}
