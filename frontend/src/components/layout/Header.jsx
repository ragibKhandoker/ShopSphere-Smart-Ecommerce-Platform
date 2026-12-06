import { Heart, Menu, Search, ShoppingCart, User } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useShop } from '../../context/ShopContext.jsx';
import { formatPrice } from '../../utils/format.js';
import Logo from '../common/Logo.jsx';

export default function Header({ categories, onOpenMenu }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { cartCount, subtotal, wishlist, setCartOpen } = useShop();

  const [query, setQuery] = useState(params.get('q') || '');
  const [category, setCategory] = useState(params.get('category') || '');

  // Keep the search box in sync when the URL changes (e.g. clicking a category link).
  useEffect(() => {
    setQuery(params.get('q') || '');
    setCategory(params.get('category') || '');
  }, [params]);

  const onSubmit = (e) => {
    e.preventDefault();
    const next = new URLSearchParams();
    if (query.trim()) next.set('q', query.trim());
    if (category) next.set('category', category);
    navigate(`/shop${next.toString() ? `?${next}` : ''}`);
  };

  return (
    <header className="header">
      <div className="container header__inner">
        <button className="header__menu-btn" aria-label="Open menu" onClick={onOpenMenu}>
          <Menu size={24} />
        </button>

        <Logo />

        <form className="search-bar" role="search" onSubmit={onSubmit}>
          <select
            className="search-bar__select"
            aria-label="Category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            <option value="">All Categories</option>
            {categories.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </select>
          <input
            className="search-bar__input"
            type="search"
            placeholder="Search for products, brands and more…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button className="search-bar__btn" type="submit" aria-label="Search">
            <Search size={20} />
          </button>
        </form>

        <div className="header__actions">
          <a href="#" className="header__action header__action--account">
            <User size={22} />
            <span className="header__action-text">
              <small>Hello, Sign in</small>
              <strong>Account</strong>
            </span>
          </a>
          <a href="#" className="header__action" aria-label="Wishlist">
            <span className="header__icon">
              <Heart size={22} />
              {wishlist.length > 0 && <span className="badge">{wishlist.length}</span>}
            </span>
          </a>
          <button className="header__action" onClick={() => setCartOpen(true)} aria-label="Open cart">
            <span className="header__icon">
              <ShoppingCart size={22} />
              {cartCount > 0 && <span className="badge">{cartCount > 99 ? '99+' : cartCount}</span>}
            </span>
            <span className="header__action-text">
              <small>My Cart</small>
              <strong>{formatPrice(subtotal)}</strong>
            </span>
          </button>
        </div>
      </div>
    </header>
  );
}
