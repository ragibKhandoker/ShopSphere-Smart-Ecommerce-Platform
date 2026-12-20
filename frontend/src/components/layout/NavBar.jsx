import { X } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { navLinks } from '../../data/siteContent.js';
import CategoryMenu, { MobileCategoryMenu } from '../category/CategoryMenu.tsx';
import Logo from '../common/Logo.jsx';

export default function NavBar({ menuOpen, onCloseMenu }) {
  const location = useLocation();
  const current = `${location.pathname}${location.search}`;
  const { user } = useAuth();

  // Close the phone menu after navigating.
  useEffect(() => {
    onCloseMenu();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  return (
    <>
      <nav className="navbar" aria-label="Main">
        <div className="container navbar__inner">
          <CategoryMenu />

          <ul className="navbar__links">
            {navLinks.map((l) => (
              <li key={l.label}>
                <Link to={l.to} className={current === l.to ? 'is-active' : ''}>
                  {l.label}
                  {l.badge && <span className={`nav-badge nav-badge--${l.badge.tone}`}>{l.badge.text}</span>}
                </Link>
              </li>
            ))}
          </ul>

          <div className="navbar__extras">
            <Link to="/campaigns" className="navbar__deal">
              Up to 50% off today
            </Link>
          </div>
        </div>
      </nav>

      {/* Mobile drawer */}
      <div className={`drawer-overlay ${menuOpen ? 'is-open' : ''}`} onClick={onCloseMenu} />
      <aside className={`mobile-menu ${menuOpen ? 'is-open' : ''}`} aria-hidden={!menuOpen}>
        <div className="mobile-menu__head">
          <Logo />
          <button onClick={onCloseMenu} aria-label="Close menu">
            <X size={22} />
          </button>
        </div>
        {user ? (
          <Link to={user.role === 'admin' ? '/admin/dashboard' : '/account'} className="mobile-menu__account">
            Hello, {user.name.split(' ')[0]}. Go to {user.role === 'admin' ? 'the admin area' : 'my account'}
          </Link>
        ) : (
          <div className="auth-buttons auth-buttons--block">
            <Link to="/login" className="auth-btn auth-btn--outline">
              Sign in
            </Link>
            <Link to="/register" className="auth-btn auth-btn--solid">
              Register
            </Link>
          </div>
        )}
        <ul className="mobile-menu__links">
          {navLinks.map((l) => (
            <li key={l.label}>
              <Link to={l.to}>
                {l.label}
                {l.badge && <span className={`nav-badge nav-badge--${l.badge.tone}`}>{l.badge.text}</span>}
              </Link>
            </li>
          ))}
          <li>
            <Link to="/how-it-works">How It Works</Link>
          </li>
        </ul>
        <p className="mobile-menu__label">Categories</p>
        <MobileCategoryMenu />
      </aside>
    </>
  );
}
