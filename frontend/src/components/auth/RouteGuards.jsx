import { Loader2 } from 'lucide-react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';

const Checking = () => (
  <div className="container empty-state">
    <Loader2 size={28} className="spin" />
    <span>Checking your session…</span>
  </div>
);

// Only for signed-in users; others go to /login and come back afterwards.
export function ProtectedRoute() {
  const { isAuthenticated, initializing } = useAuth();
  const location = useLocation();
  if (initializing) return <Checking />;
  if (!isAuthenticated) return <Navigate to="/login" replace state={{ from: location }} />;
  return <Outlet />;
}

// Login / register pages. Once the user is signed in (including right after submitting the form)
// they go back to the page that sent them here, or to the homepage.
export function GuestRoute() {
  const { isAuthenticated, initializing } = useAuth();
  const location = useLocation();
  if (initializing) return <Checking />;
  if (isAuthenticated) {
    const from = location.state?.from;
    const to = from?.pathname && !['/login', '/register'].includes(from.pathname) ? `${from.pathname}${from.search || ''}` : '/';
    return <Navigate to={to} replace />;
  }
  return <Outlet />;
}
