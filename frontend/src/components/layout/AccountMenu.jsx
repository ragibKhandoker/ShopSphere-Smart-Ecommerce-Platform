import { ChevronDown, User } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { chatHome } from '../../context/ChatContext.tsx';
import { notificationsHome } from '../../context/NotificationContext.tsx';
import ChatUnreadBadge from '../chat/ChatUnreadBadge.tsx';
import InstallAppButton from '../pwa/InstallAppButton.tsx';
import { useShop } from '../../context/ShopContext.tsx';
import { initials } from '../../utils/format.js';

// Header account area: "Sign in / Register" for guests, avatar + dropdown for signed-in users.
export default function AccountMenu() {
  const { user, isAuthenticated, logout } = useAuth();
  const { notify } = useShop();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!open) return;
    const onClick = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (!isAuthenticated) {
    return (
      <>
        {/* Wide screens: two separate buttons */}
        <div className="auth-buttons">
          <Link to="/login" state={{ from: location }} className="auth-btn auth-btn--outline">
            Sign in
          </Link>
          <Link to="/register" state={{ from: location }} className="auth-btn auth-btn--solid">
            Register
          </Link>
        </div>
        {/* Narrower screens: a single icon (the login page links to registration) */}
        <Link to="/login" state={{ from: location }} className="header__circle header__icon-btn auth-icon" aria-label="Sign in or register">
          <User size={20} />
        </Link>
      </>
    );
  }

  // Admins get the store's tools here instead of the shopping links.
  const isAdmin = user.role === 'admin';

  const onLogout = async () => {
    setOpen(false);
    await logout();
    notify('See you soon! Your cart and wishlist are saved in your account.', {
      title: 'Signed out successfully',
      variant: 'info',
    });
    navigate('/', { replace: true });
  };

  return (
    <div className="account-menu" ref={ref}>
      <button
        className={`account-trigger ${open ? 'is-open' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={`Account menu for ${user.name}`}
      >
        <span className="account-trigger__avatar" aria-hidden="true">
          {initials(user.name)}
        </span>
        <span className="account-trigger__name">{user.name.split(' ')[0]}</span>
        <ChevronDown size={16} className="account-trigger__chevron" aria-hidden="true" />
      </button>

      {open && (
        <div className="account-menu__panel" role="menu">
          <div className="account-menu__head">
            <span className="account-trigger__avatar account-menu__avatar">{initials(user.name)}</span>
            <div>
              <strong>{user.name}</strong>
              <small>{user.email}</small>
              <span className="account-menu__role">{isAdmin ? 'Administrator' : user.role === 'seller' ? 'Seller' : 'Buyer'}</span>
            </div>
          </div>
          {/* Only the links scroll when the list is taller than the window: name and Sign out stay in view. */}
          <div className="account-menu__items" role="none">
            {!isAdmin && (
              <>
                <Link to="/account" role="menuitem">
                  My account
                </Link>
                <Link to="/my-orders" role="menuitem">
                  My orders
                </Link>
                <Link to={notificationsHome(user.role)} role="menuitem">
                  Notifications
                </Link>
                <Link to={chatHome(user.role)} role="menuitem" className="account-menu__with-badge">
                  Messages
                  <ChatUnreadBadge className="account-menu__badge" />
                </Link>
                <Link to="/wishlist" role="menuitem">
                  Wishlist
                </Link>
                <Link to="/account/coupons" role="menuitem">
                  My coupons
                </Link>
                <Link to="/account/addresses" role="menuitem">
                  Saved addresses
                </Link>
              </>
            )}
            {isAdmin && (
              <>
                <Link to="/admin/profile" role="menuitem">
                  Admin profile
                </Link>
                <Link to="/admin/dashboard" role="menuitem">
                  Admin dashboard
                </Link>
                <Link to="/admin/products" role="menuitem">
                  Products
                </Link>
                <Link to="/admin/products/new" role="menuitem">
                  Add product
                </Link>
                <Link to="/admin/categories" role="menuitem">
                  Categories
                </Link>
                <Link to="/admin/brands" role="menuitem">
                  Brands
                </Link>
                <Link to="/admin/orders" role="menuitem">
                  Manage orders
                </Link>
                <Link to="/admin/users" role="menuitem">
                  Users
                </Link>
                <Link to="/admin/sellers" role="menuitem">
                  Sellers
                </Link>
                <Link to="/admin/coupons" role="menuitem">
                  Coupons
                </Link>
                <Link to="/admin/messages" role="menuitem">
                  Admin messages
                </Link>
                <Link to="/admin/emails" role="menuitem">
                  Email delivery
                </Link>
                <Link to="/admin/consent" role="menuitem">
                  Cookie consent
                </Link>
                <Link to="/admin/account-deletions" role="menuitem">
                  Account deletions
                </Link>
                <Link to="/admin/audit-logs" role="menuitem">
                  Audit logs
                </Link>
                <Link to="/admin/security" role="menuitem">
                  Security headers
                </Link>
                <Link to="/admin/database" role="menuitem">
                  Database maintenance
                </Link>
              </>
            )}
            {user.role === 'seller' && (
              <Link to="/seller" role="menuitem">
                Seller Center
              </Link>
            )}
            <InstallAppButton variant="menu" onDone={() => setOpen(false)} />
          </div>
          <button role="menuitem" className="account-menu__logout" onClick={onLogout}>
            Sign out
          </button>
        </div>
      )}
    </div>
  );
}
