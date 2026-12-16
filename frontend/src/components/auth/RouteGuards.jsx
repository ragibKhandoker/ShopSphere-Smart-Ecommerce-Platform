import { Loader2 } from 'lucide-react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { closedAccount } from '../../utils/pendingRestore.ts';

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
  // Admin pages open the form on its Admin option.
  const login = /^\/admin(\/|$)/.test(location.pathname) ? '/login?type=admin' : '/login';
  if (!isAuthenticated) {
    // Just closed the account: its sessions ended, which is expected. Show the result, not the sign-in form.
    if (closedAccount.get()) return <Navigate to="/account-closed" replace />;
    return <Navigate to={login} replace state={{ from: location }} />;
  }
  return <Outlet />;
}

// The shopper's own account pages (/account, /account/profile). Admins have their own profile page.
export function ShopperRoute() {
  const { user } = useAuth();
  return user?.role === 'admin' ? <Navigate to="/admin/profile" replace /> : <Outlet />;
}

// Login / register pages. Once the user is signed in (including right after submitting the form)
// they go back to the page that sent them here, or to the homepage.
// Sellers who came straight to the login / register page land in their Seller Center.
// Admins always land in the admin area: on the admin page they asked for, or the dashboard.
export function GuestRoute() {
  const { user, isAuthenticated, initializing } = useAuth();
  const location = useLocation();
  if (initializing) return <Checking />;
  if (isAuthenticated) {
    const from = location.state?.from;
    if (user?.role === 'admin') {
      const wanted = /^\/admin\//.test(from?.pathname ?? '') ? `${from.pathname}${from.search || ''}` : '/admin/dashboard';
      return <Navigate to={wanted} replace />;
    }
    const home = user?.role === 'seller' ? '/seller' : '/';
    const to =
      from?.pathname && !['/login', '/register', '/verify-email', '/verify-identity'].includes(from.pathname)
        ? `${from.pathname}${from.search || ''}`
        : home;
    return <Navigate to={to} replace />;
  }
  return <Outlet />;
}
