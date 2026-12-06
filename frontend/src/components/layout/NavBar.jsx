import { ChevronDown, LayoutGrid, Phone, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { navLinks, store } from '../../data/siteContent.js';
import Logo from '../common/Logo.jsx';

export default function NavBar({ categories, menuOpen, onCloseMenu }) {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef(null);
  const location = useLocation();

  // Close menus after navigating.
  useEffect(() => {
    setDropdownOpen(false);
    onCloseMenu();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [location.pathname, location.search]);

  useEffect(() => {
    const onClick = (e) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target)) setDropdownOpen(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, []);

  const isLinkActive = (to) => `${location.pathname}${location.search}` === to;

  return (
    <>
      <nav className="navbar">
        <div className="container navbar__inner">
          <div className="cat-dropdown" ref={dropdownRef}>
            <button className="cat-dropdown__btn" onClick={() => setDropdownOpen((o) => !o)}>
              <LayoutGrid size={18} />
              Browse Categories
              <ChevronDown size={16} className={dropdownOpen ? 'rotate' : ''} />
            </button>
            {dropdownOpen && (
              <ul className="cat-dropdown__menu">
                {categories.map((c) => (
                  <li key={c.slug}>
                    <Link to={`/shop?category=${c.slug}`}>
                      <img src={c.image} alt="" />
                      <span>{c.name}</span>
                      <small>{c.productCount}</small>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <ul className="navbar__links">
            {navLinks.map((l) => (
              <li key={l.label}>
                <NavLink to={l.to} className={() => (isLinkActive(l.to) ? 'active' : '')} end>
                  {l.label}
                </NavLink>
              </li>
            ))}
          </ul>

          <a className="navbar__hotline" href={`tel:${store.hotline.replace(/[^+\d]/g, '')}`}>
            <Phone size={18} />
            <span>
              <small>24/7 Hotline</small>
              <strong>{store.hotline}</strong>
            </span>
          </a>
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
        <ul className="mobile-menu__links">
          {navLinks.map((l) => (
            <li key={l.label}>
              <Link to={l.to}>{l.label}</Link>
            </li>
          ))}
        </ul>
        <p className="mobile-menu__label">Categories</p>
        <ul className="mobile-menu__cats">
          {categories.map((c) => (
            <li key={c.slug}>
              <Link to={`/shop?category=${c.slug}`}>
                <img src={c.image} alt="" />
                {c.name}
              </Link>
            </li>
          ))}
        </ul>
      </aside>
    </>
  );
}
