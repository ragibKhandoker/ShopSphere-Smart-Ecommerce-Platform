import { ChevronDown, Heart, Menu, ShoppingBag } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useShop } from '../../context/ShopContext.jsx';
import { formatPrice } from '../../utils/format.js';
import Logo from '../common/Logo.jsx';
import ThemeToggle from '../common/ThemeToggle.jsx';
import AccountMenu from './AccountMenu.jsx';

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
          <Menu size={22} />
        </button>

        <Logo />

        <form className="search-bar" role="search" onSubmit={onSubmit}>
          <label className="search-bar__category">
            <span className="sr-only">Category</span>
            <select value={category} onChange={(e) => setCategory(e.target.value)}>
              <option value="">All Categories</option>
              {categories.map((c) => (
                <option key={c.slug} value={c.slug}>
                  {c.name}
                </option>
              ))}
            </select>
            <ChevronDown size={16} aria-hidden="true" />
          </label>
          <input
            className="search-bar__input"
            type="search"
            placeholder="Search products and brands"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            aria-label="Search products"
          />
          <button className="search-bar__btn" type="submit">
            Search
          </button>
        </form>

        <div className="header__actions">
          <AccountMenu />

          <ThemeToggle />

          <a href="#" className="header__circle header__icon-btn" aria-label={`Wishlist, ${wishlist.length} items`}>
            <Heart size={20} />
            {wishlist.length > 0 && <span className="badge">{wishlist.length}</span>}
          </a>

          <button className="header__cart" onClick={() => setCartOpen(true)} aria-label={`Open cart, ${cartCount} items`}>
            <span className="header__cart-icon">
              <ShoppingBag size={20} />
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
