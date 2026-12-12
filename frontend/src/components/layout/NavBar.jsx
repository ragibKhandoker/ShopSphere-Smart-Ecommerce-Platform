import { ChevronDown, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext.jsx';
import { navLinks } from '../../data/siteContent.js';
import { fixedImg } from '../../utils/image.js';
import Logo from '../common/Logo.jsx';

export default function NavBar({ categories, menuOpen, onCloseMenu }) {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef(null);
  const location = useLocation();
  const current = `${location.pathname}${location.search}`;
  const { user } = useAuth();

  // Close menus after navigating.
  useEffect(() => {
    setDropdownOpen(false);
    onCloseMenu();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current]);

  useEffect(() => {
    const onClick = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) setDropdownOpen(false);
    };
    const onKey = (e) => e.key === 'Escape' && setDropdownOpen(false);
    document.addEventListener('mousedown', onClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onClick);
      document.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <>
      <nav className="navbar" aria-label="Main">
        <div className="container navbar__inner">
          <div className="cat-dropdown" ref={dropdownRef}>
            <button
              className={`cat-dropdown__btn ${dropdownOpen ? 'is-open' : ''}`}
              onClick={() => setDropdownOpen((o) => !o)}
              aria-expanded={dropdownOpen}
            >
              <span>Shop by Category</span>
              <ChevronDown size={16} className="cat-dropdown__chevron" />
            </button>
            {dropdownOpen && (
              <ul className="cat-dropdown__menu">
                {categories.map((c) => (
                  <li key={c.slug}>
                    <Link to={`/shop?category=${c.slug}`}>
                      <img {...fixedImg(c.image, 48)} alt="" loading="lazy" decoding="async" />
                      <span>
                        {c.name}
                        <small>{c.productCount} products</small>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>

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
            <Link to="/shop?deal=flash" className="navbar__deal">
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
        </ul>
        <p className="mobile-menu__label">Categories</p>
        <ul className="mobile-menu__cats">
          {categories.map((c) => (
            <li key={c.slug}>
              <Link to={`/shop?category=${c.slug}`}>
                <img {...fixedImg(c.image, 40)} alt="" loading="lazy" decoding="async" />
                {c.name}
              </Link>
            </li>
          ))}
        </ul>
      </aside>
    </>
  );
}
